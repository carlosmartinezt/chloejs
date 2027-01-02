// An agent's own folder, read from the page and written back to.
//
// Markdown is writable and nothing else is. Words are what the page is for,
// and the watcher makes a saved skill live in under a second. A .ts saved from
// a browser would be live just as fast with nothing type checking it, so code
// is edited where `npm run check` runs.
//
// The agent's memory is never reached from here, even when it is a folder
// inside this one: a token may read these routes, and every read of a memory
// is recorded first, by serve/memory.ts and nothing else.
//
// The edge of the folder is confine()'s job, inside the calls below: a path
// from the page is as untrusted as a path from a model.
import { existsSync, realpathSync, statSync } from "node:fs";
import { readFile, rename, rm, writeFile } from "node:fs/promises";
import { join, sep } from "node:path";
import { pathToFileURL } from "node:url";

import { confine } from "#chloe/core/confine";
import { settingsAndBody } from "#chloe/core/markdown";
import { agentDir, memoryDir } from "#chloe/core/paths";
import { listFiles, readFiles, writeFiles } from "#chloe/services/filesService";
import { parse } from "#chloe/timer/cron";

export interface Entry {
  name: string;
  path: string;
  dir: boolean;
  children?: Entry[];
}

/** Deep enough for any agent folder, and an end to it if something links in a circle. */
const DEPTH = 6;

/** Made by a program, not by anybody, so it is not part of what an agent is. */
const JUNK = ["__pycache__", "node_modules"];

/** Whether a path is the agent's memory or inside it, however either is reached. */
function inMemory(agent: string, path: string): boolean {
  const memory = memoryDir(agent);
  if (!memory || !existsSync(memory)) return false;
  const real = realpathSync(memory);
  let resolved = path;
  try {
    resolved = realpathSync(path);
  } catch {
    // Not there yet, or a broken link: compared as written.
  }
  return resolved === real || resolved.startsWith(real + sep);
}

/** Everything in one agent's folder, folders first, as a tree. */
export async function tree(agent: string, path = "", depth = 0): Promise<Entry[]> {
  const { entries } = await listFiles(agentDir(agent), path || undefined);
  const out: Entry[] = [];
  for (const entry of entries) {
    const dir = entry.endsWith("/");
    const name = dir ? entry.slice(0, -1) : entry;
    if (JUNK.includes(name)) continue;
    const at = path ? `${path}/${name}` : name;
    if (inMemory(agent, join(agentDir(agent), at))) continue;
    out.push({
      name,
      path: at,
      dir,
      children: dir && depth < DEPTH ? await tree(agent, at, depth + 1) : undefined,
    });
  }
  return out.sort((a, b) => Number(b.dir) - Number(a.dir) || a.name.localeCompare(b.name));
}

/** What the page may write back. */
export const editable = (path: string): boolean => path.endsWith(".md");

/**
 * One thing in the folder, whichever kind it is. Every path in the tree is an
 * address, so a folder answers with what is in it rather than with an error.
 * Nothing there is `null`, which the route turns into a 404, and so is the
 * agent's memory.
 */
export async function open(agent: string, path: string) {
  const resolved = confine(agentDir(agent), path);
  if (!existsSync(resolved) || inMemory(agent, resolved)) return null;
  if (statSync(resolved).isDirectory()) {
    return { path, dir: true as const, entries: await tree(agent, path) };
  }
  const file = await readFiles(agentDir(agent), path);
  return { path, dir: false as const, content: file.content, editable: editable(path) };
}

export async function save(agent: string, path: string, content: string) {
  if (!editable(path)) throw new Error(`${path} is not markdown.`);
  if (inMemory(agent, confine(agentDir(agent), path))) throw new Error(`${path} is in the agent's memory.`);
  const written = await writeFiles(agentDir(agent), path, content);
  return { path, bytes: written.bytes };
}

const SKILL_NAME = /^[a-z0-9][a-z0-9_-]{0,63}$/;
const SKILL_FILE_PATH = /^skills\/([^/]+)\.md$/;
const SKILL_FOLDER_PATH = /^skills\/([^/]+)\/SKILL\.md$/;

/** Normalize a human skill name into a folder slug, or throw if empty/invalid. */
export function skillSlug(raw: string): string {
  const slug = raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, "-")
    .replace(/^-+|-+$/g, "");
  if (!slug || !SKILL_NAME.test(slug)) {
    throw new Error("Skill name must start with a letter or number and use only letters, numbers, hyphens, or underscores.");
  }
  return slug;
}

/** Create a new skill at `skills/<slug>/SKILL.md` in the agent's folder. */
export async function createSkill(
  agent: string,
  input: { name: string; description?: string; body?: string },
): Promise<{ path: string; name: string }> {
  const slug = skillSlug(input.name);
  const root = agentDir(agent);
  const folderPath = confine(root, `skills/${slug}`);
  const flatPath = confine(root, `skills/${slug}.md`);
  if (inMemory(agent, folderPath) || inMemory(agent, flatPath)) {
    throw new Error("Skills folder cannot point into memory.");
  }
  if (existsSync(folderPath) || existsSync(flatPath)) {
    throw new Error(`A skill named "${slug}" already exists.`);
  }
  const desc = (input.description ?? "").replace(/\r?\n+/g, " ").trim();
  const body = (input.body ?? "").trim();
  const front = [`name: ${slug}`, ...(desc ? [`description: ${desc}`] : [])].join("\n");
  const content = `---\n${front}\n---\n\n${body ? `${body}\n` : ""}`;
  const rel = `skills/${slug}/SKILL.md`;
  await writeFiles(root, rel, content);
  return { path: rel, name: slug };
}

/** Delete an agent-owned skill file (`skills/<name>.md`) or skill folder (`skills/<name>/SKILL.md`). */
export async function deleteSkill(agent: string, path: string): Promise<{ deleted: string }> {
  const root = agentDir(agent);
  const folderMatch = SKILL_FOLDER_PATH.exec(path);
  const fileMatch = SKILL_FILE_PATH.exec(path);
  if (!folderMatch && !fileMatch) {
    throw new Error(`${path} is not a skill in this agent's skills/ folder.`);
  }
  const target = folderMatch ? confine(root, `skills/${folderMatch[1]}`) : confine(root, path);
  if (inMemory(agent, target)) throw new Error(`${path} is in the agent's memory.`);
  if (!existsSync(target)) throw new Error(`${path} does not exist in this agent's folder.`);
  await rm(target, { recursive: Boolean(folderMatch), force: false });
  return { deleted: path };
}

const ROUTINE_FILE_PATH = /^(?:routines|jobs)\/([^/]+)\.md$/;
const ROUTINE_CODE_PATH = /^(?:routines|jobs)\/([^/]+)\.ts$/;

export interface RoutineFields {
  id?: string;
  description?: string;
  cron?: string;
  timezone?: string;
  model?: string;
  effort?: string;
  prompt?: string;
  code?: string;
  kind?: "prompt" | "code" | "workflow";
}

function validateCron(cron?: string): string {
  const trimmed = cron?.trim() ?? "";
  if (trimmed) {
    try {
      parse(trimmed);
    } catch (error) {
      throw new Error(`Invalid cron schedule "${trimmed}": ${error instanceof Error ? error.message : String(error)}`);
    }
  }
  return trimmed;
}

function formatRoutineMarkdown(input: RoutineFields): string {
  const prompt = (input.prompt ?? "").trim();
  if (!prompt) throw new Error("Routine instructions cannot be empty.");
  const cron = validateCron(input.cron);
  const clean = (value?: string) => value?.replace(/\r?\n+/g, " ").trim() ?? "";
  const lines = [
    clean(input.description) ? `description: ${clean(input.description)}` : "",
    cron ? `cron: "${cron}"` : "",
    clean(input.timezone) ? `timezone: ${clean(input.timezone)}` : "",
    clean(input.model) ? `model: ${clean(input.model)}` : "",
    clean(input.effort) ? `effort: ${clean(input.effort)}` : "",
  ].filter(Boolean);
  return lines.length > 0 ? `---\n${lines.join("\n")}\n---\n\n${prompt}\n` : `${prompt}\n`;
}

/** Patch a top-level string/expression property inside `defineRoutine({ ... })` or `defineJob({ ... })`. */
function patchTsDefineProp(source: string, key: string, value: string | undefined): string {
  const callMatch = /\bdefine(?:Routine|Job)\s*\(\s*\{/.exec(source);
  if (!callMatch) return source;
  const start = callMatch.index + callMatch[0].length;
  // Find matching property line near the top of the defineRoutine/defineJob object.
  const tail = source.slice(start);
  const propRe = new RegExp(`(^|\\n)([ \\t]*)${key}\\s*:[^\\n]*,?`, "m");
  const found = propRe.exec(tail);
  // Only replace if it appears before `run:` or `markdown:` (or anywhere if those aren't present).
  const bodyIdx = /\n[ \t]*(?:run|markdown)\s*:/.exec(tail)?.index ?? tail.length;
  const encoded = value === undefined ? undefined : JSON.stringify(value);

  if (found && found.index < bodyIdx) {
    const absStart = start + found.index;
    const absEnd = absStart + found[0].length;
    if (encoded === undefined) {
      return source.slice(0, absStart) + source.slice(absEnd);
    }
    const lead = found[1];
    const indent = found[2];
    return `${source.slice(0, absStart)}${lead}${indent}${key}: ${encoded},${source.slice(absEnd)}`;
  }

  if (encoded === undefined) return source;
  // Insert right after `defineRoutine({`
  const indentMatch = /\n([ \t]+)\S/.exec(tail);
  const indent = indentMatch ? indentMatch[1] : "  ";
  return `${source.slice(0, start)}\n${indent}${key}: ${encoded},${source.slice(start)}`;
}

/** Patch `name`, `description`, `cron`, and `timezone` in a workflow.yaml file. */
function patchWorkflowYaml(source: string, patch: { id?: string; description?: string; cron?: string; timezone?: string }): string {
  let out = source;
  const setTop = (key: string, val: string) => {
    const re = new RegExp(`^(${key}:)[ \\t]*.*$`, "m");
    if (re.test(out)) {
      out = out.replace(re, `$1 ${val}`);
    } else {
      out = `${key}: ${val}\n${out}`;
    }
  };
  if (patch.id !== undefined) setTop("name", patch.id);
  if (patch.description !== undefined) setTop("description", patch.description);
  if (patch.cron !== undefined) {
    if (patch.cron) {
      if (/^[ \t]+cron:[ \t]*.*$/m.test(out)) {
        out = out.replace(/^([ \t]+cron:)[ \t]*.*$/m, `$1 "${patch.cron}"`);
      } else if (/^triggers:/m.test(out)) {
        const tzLine = patch.timezone ? `\n    timezone: ${patch.timezone}` : "";
        out = out.replace(/^triggers:[ \t]*$/m, `triggers:\n  - type: schedule\n    cron: "${patch.cron}"${tzLine}`);
      } else {
        const tzLine = patch.timezone ? `\n    timezone: ${patch.timezone}` : "";
        out = `${out.trimEnd()}\ntriggers:\n  - type: schedule\n    cron: "${patch.cron}"${tzLine}\n`;
      }
    } else {
      // Remove schedule trigger lines if cron cleared
      out = out.replace(/^[ \t]*-[ \t]*type:[ \t]*schedule\r?\n(?:[ \t]+(?:cron|timezone):.*\r?\n?)*/m, "");
    }
  }
  if (patch.timezone !== undefined && patch.timezone) {
    if (/^[ \t]+timezone:[ \t]*.*$/m.test(out)) {
      out = out.replace(/^([ \t]+timezone:)[ \t]*.*$/m, `$1 ${patch.timezone}`);
    } else if (/^[ \t]+cron:[ \t]*.*$/m.test(out)) {
      out = out.replace(/^([ \t]+)(cron:.*)$/m, `$1$2\n$1timezone: ${patch.timezone}`);
    }
  }
  return out;
}

/** Build a clean starter TypeScript code routine when creating a new code routine. */
function defaultCodeRoutine(id: string, description: string, cron: string, timezone: string, customCode?: string): string {
  const trimmed = customCode?.trim() ?? "";
  if (trimmed && /\bdefine(?:Routine|Job)\s*\(/.test(trimmed)) {
    let out = patchTsDefineProp(trimmed, "id", id);
    if (description) out = patchTsDefineProp(out, "description", description);
    out = patchTsDefineProp(out, "cron", cron || undefined);
    if (timezone) out = patchTsDefineProp(out, "timezone", timezone);
    return out.endsWith("\n") ? out : `${out}\n`;
  }
  const bodyLines = trimmed
    ? trimmed.split("\n").map((line) => `    ${line}`).join("\n")
    : `    return await work.step("run", async () => {\n      return "Done";\n    });`;
  const props = [
    `  id: ${JSON.stringify(id)},`,
    `  description: ${JSON.stringify(description || `Run ${id}`)},`,
    ...(cron ? [`  cron: ${JSON.stringify(cron)},`] : []),
    ...(timezone ? [`  timezone: ${JSON.stringify(timezone)},`] : []),
  ].join("\n");
  return `import { defineRoutine } from "@chloejs/core";\n\nexport default defineRoutine({\n${props}\n  run: async (work) => {\n${bodyLines}\n  },\n});\n`;
}

/** Read any routine (markdown prompt, TypeScript code, or external workflow.yaml) for editing. */
export async function readRoutineFile(
  agent: string,
  job: { id: string; description?: string; cron?: string; timezone: string; model?: string; effort?: string; files: string[]; sourceFile?: string; run?: unknown },
): Promise<{
  kind: "prompt" | "code" | "workflow";
  id: string;
  path: string;
  description: string;
  cron: string;
  timezone: string;
  model: string;
  effort: string;
  prompt: string;
  code: string;
  deletable: boolean;
}> {
  if (job.sourceFile && existsSync(job.sourceFile)) {
    const raw = await readFile(job.sourceFile, "utf8");
    return {
      kind: "workflow",
      id: job.id,
      path: job.sourceFile,
      description: job.description ?? "",
      cron: job.cron ?? "",
      timezone: job.timezone || "UTC",
      model: "",
      effort: "",
      prompt: "",
      code: raw,
      deletable: false,
    };
  }
  const root = agentDir(agent);
  const tsPath = job.files.find((f) => ROUTINE_CODE_PATH.test(f));
  if (tsPath) {
    const target = confine(root, tsPath);
    if (inMemory(agent, target)) throw new Error(`${tsPath} is in the agent's memory.`);
    const file = await readFiles(root, tsPath);
    return {
      kind: "code",
      id: job.id,
      path: tsPath,
      description: job.description ?? "",
      cron: job.cron ?? "",
      timezone: job.timezone || "UTC",
      model: job.model ?? "",
      effort: job.effort ?? "",
      prompt: "",
      code: file.content,
      deletable: tsPath.startsWith("routines/"),
    };
  }
  const mdPath = job.files.find((f) => ROUTINE_FILE_PATH.test(f));
  if (!mdPath) throw new Error(`Routine "${job.id}" has no editable file on disk.`);
  const target = confine(root, mdPath);
  if (inMemory(agent, target)) throw new Error(`${mdPath} is in the agent's memory.`);
  if (!existsSync(target)) throw new Error(`${mdPath} does not exist.`);
  const file = await readFiles(root, mdPath);
  const { settings, body } = settingsAndBody(file.content);
  return {
    kind: "prompt",
    id: job.id,
    path: mdPath,
    description: settings.description ?? "",
    cron: settings.cron ?? "",
    timezone: settings.timezone ?? job.timezone ?? "",
    model: settings.model ?? "",
    effort: settings.effort ?? "",
    prompt: body,
    code: "",
    deletable: true,
  };
}

/** Create a new prompt (`routines/<slug>.md`) or code (`routines/<slug>.ts`) routine. */
export async function createRoutine(
  agent: string,
  input: RoutineFields & { id: string },
): Promise<{ path: string; id: string; kind: "prompt" | "code" }> {
  const id = skillSlug(input.id);
  const kind = input.kind === "code" ? "code" : "prompt";
  const root = agentDir(agent);
  const mdRel = `routines/${id}.md`;
  const tsRel = `routines/${id}.ts`;
  const mdTarget = confine(root, mdRel);
  const tsTarget = confine(root, tsRel);
  if (inMemory(agent, mdTarget) || inMemory(agent, tsTarget)) {
    throw new Error("Routines folder cannot point into memory.");
  }
  if (existsSync(mdTarget) || existsSync(tsTarget)) {
    throw new Error(`A routine named "${id}" already exists.`);
  }
  if (kind === "code") {
    const cron = validateCron(input.cron);
    const content = defaultCodeRoutine(id, (input.description ?? "").trim(), cron, (input.timezone ?? "").trim(), input.code);
    await writeFiles(root, tsRel, content);
    try {
      const mod = (await import(`${pathToFileURL(tsTarget).href}?t=${Date.now()}`)) as { default?: unknown };
      if (!mod.default) throw new Error("Code routine must export default defineRoutine({ ... }).");
    } catch (error) {
      await rm(tsTarget, { force: true }).catch(() => undefined);
      throw new Error(`Code routine failed to load: ${error instanceof Error ? error.message : String(error)}`);
    }
    return { path: tsRel, id, kind };
  }
  const content = formatRoutineMarkdown(input);
  await writeFiles(root, mdRel, content);
  return { path: mdRel, id, kind };
}

/** Update an existing prompt, TypeScript code, or external workflow routine. */
export async function updateRoutine(
  agent: string,
  job: { id: string; files: string[]; sourceFile?: string },
  input: RoutineFields,
): Promise<{ path: string; id: string; kind: "prompt" | "code" | "workflow" }> {
  const cron = validateCron(input.cron);
  const nextId = input.id?.trim() ? skillSlug(input.id) : job.id;

  // External workflow.yaml routine
  if (job.sourceFile && existsSync(job.sourceFile)) {
    const before = await readFile(job.sourceFile, "utf8");
    const base = input.code !== undefined ? input.code : before;
    const patched = patchWorkflowYaml(base, {
      id: nextId,
      description: input.description?.replace(/\r?\n+/g, " ").trim(),
      cron,
      timezone: input.timezone?.trim(),
    });
    await writeFile(job.sourceFile, patched, "utf8");
    return { path: job.sourceFile, id: nextId, kind: "workflow" };
  }

  const root = agentDir(agent);
  const tsPath = job.files.find((f) => ROUTINE_CODE_PATH.test(f));
  if (tsPath) {
    const target = confine(root, tsPath);
    if (inMemory(agent, target)) throw new Error(`${tsPath} is in the agent's memory.`);
    if (!existsSync(target)) throw new Error(`${tsPath} does not exist.`);
    const before = (await readFiles(root, tsPath)).content;
    let next = input.code !== undefined ? input.code : before;
    next = patchTsDefineProp(next, "id", nextId);
    if (input.description !== undefined) next = patchTsDefineProp(next, "description", input.description.replace(/\r?\n+/g, " ").trim());
    if (input.cron !== undefined) next = patchTsDefineProp(next, "cron", cron || undefined);
    if (input.timezone !== undefined && input.timezone.trim()) next = patchTsDefineProp(next, "timezone", input.timezone.trim());

    let finalPath = tsPath;
    let finalTarget = target;
    const renamed = nextId !== job.id && tsPath.startsWith("routines/");
    if (renamed) {
      finalPath = `routines/${nextId}.ts`;
      finalTarget = confine(root, finalPath);
      if (existsSync(finalTarget)) throw new Error(`A routine named "${nextId}" already exists.`);
    }
    await writeFiles(root, finalPath, next);
    try {
      const mod = (await import(`${pathToFileURL(finalTarget).href}?t=${Date.now()}`)) as { default?: unknown };
      if (!mod.default) throw new Error("Code routine must export default defineRoutine({ ... }).");
    } catch (error) {
      if (renamed) await rm(finalTarget, { force: true }).catch(() => undefined);
      else await writeFiles(root, tsPath, before);
      throw new Error(`Code routine failed to load: ${error instanceof Error ? error.message : String(error)}`);
    }
    if (renamed) await rm(target, { force: true });
    return { path: finalPath, id: nextId, kind: "code" };
  }

  const mdPath = job.files.find((f) => ROUTINE_FILE_PATH.test(f));
  if (!mdPath) throw new Error(`Routine "${job.id}" has no editable file on disk.`);
  const target = confine(root, mdPath);
  if (inMemory(agent, target)) throw new Error(`${mdPath} is in the agent's memory.`);
  if (!existsSync(target)) throw new Error(`${mdPath} does not exist.`);
  const content = formatRoutineMarkdown(input);
  let finalPath = mdPath;
  if (nextId !== job.id && mdPath.startsWith("routines/")) {
    finalPath = `routines/${nextId}.md`;
    const nextTarget = confine(root, finalPath);
    if (existsSync(nextTarget)) throw new Error(`A routine named "${nextId}" already exists.`);
    await rename(target, nextTarget);
  }
  await writeFiles(root, finalPath, content);
  return { path: finalPath, id: nextId, kind: "prompt" };
}

/** Delete an agent-owned routine file in `routines/` (or markdown `jobs/*.md`). */
export async function deleteRoutine(agent: string, path: string): Promise<{ deleted: string }> {
  const allowed = ROUTINE_FILE_PATH.test(path) || /^routines\/[^/]+\.ts$/.test(path);
  if (!allowed) throw new Error(`${path} cannot be deleted from here.`);
  const root = agentDir(agent);
  const target = confine(root, path);
  if (inMemory(agent, target)) throw new Error(`${path} is in the agent's memory.`);
  if (!existsSync(target)) throw new Error(`${path} does not exist.`);
  await rm(target, { force: false });
  return { deleted: path };
}
