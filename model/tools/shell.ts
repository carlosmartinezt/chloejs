// The shell ability's tool: runs a bash command on this machine.
//
// Off by default and opt-in per agent via `abilities: { shell: true }` or
// `abilities: { shell: { cwd: "/path/to/repo", timeout: 30 } }`. Never
// exposed to web channel visitors unless explicitly listed on the channel.
import { accessSync, constants, statSync } from "node:fs";
import { delimiter, isAbsolute, join } from "node:path";

import { tool } from "ai";
import { z } from "zod";

import type { Tools } from "#chloe/model/tool";
import { madeFolder } from "#chloe/services/receivedService";
import { run } from "#chloe/services/runService";

let hasRgCached: boolean | undefined;
function hasRg(): boolean {
  if (hasRgCached !== undefined) return hasRgCached;
  hasRgCached = (process.env.PATH ?? "").split(delimiter).some((dir) => {
    if (!dir) return false;
    try {
      accessSync(join(dir, "rg"), constants.X_OK);
      return true;
    } catch {
      return false;
    }
  });
  return hasRgCached;
}

export interface ShellOptions {
  /** Default working directory for commands. */
  cwd: string;
  /** Default command timeout in seconds (1–600). */
  timeout: number;
  /** Agent's memory folder, passed as MEMORY_FOLDER. */
  memoryFolder?: string;
  /** Agent id, used to expose MADE_FOLDER. */
  agentId: string;
}

/** A tool that runs a shell command via `bash -lc` and returns stdout, stderr, and exitCode. */
export function shellRun(options: ShellOptions) {
  const defaultTimeout = Math.min(600, Math.max(1, options.timeout || 30));
  const searchHint = hasRg() ? "rg/grep" : "grep/git grep";
  return Object.assign(
    tool({
      description:
        `Run a shell command with bash in ${options.cwd} (or another directory via cwd) and return stdout, stderr, and exitCode. ` +
        `Use this for searching code (${searchHint}), git, curl, python, CLIs, and quick inspections. ` +
        `Combine independent read-only checks into one command when practical to avoid extra round-trips.`,
      inputSchema: z.object({
        command: z.string().min(1).describe("The bash command to run."),
        cwd: z.string().optional().describe(`Optional working directory (full path). Defaults to ${options.cwd}.`),
        timeoutSeconds: z
          .number()
          .int()
          .min(1)
          .max(600)
          .optional()
          .describe(`Timeout in seconds. Defaults to ${defaultTimeout}, max 600.`),
      }),
      execute: async ({ command, cwd, timeoutSeconds }, { abortSignal }) => {
        const dir = cwd?.trim() || options.cwd;
        if (!isAbsolute(dir) || !statSync(dir, { throwIfNoEntry: false })?.isDirectory()) {
          throw new Error(`Working directory ${JSON.stringify(dir)} does not exist or is not a folder.`);
        }
        const timeoutMs = Math.min(600, Math.max(1, timeoutSeconds ?? defaultTimeout)) * 1000;
        const env: Record<string, string> = {
          MADE_FOLDER: await madeFolder(options.agentId),
          ...(options.memoryFolder ? { MEMORY_FOLDER: options.memoryFolder } : {}),
        };
        const result = await run("bash", ["-lc", command], { cwd: dir, timeoutMs, env, signal: abortSignal });
        return { ...result, cwd: dir };
      },
    }),
    { title: "Run shell", kind: "run" as const, timeLimit: 30 },
  );
}

/** The `shellRun` tool for `abilities.shell`. */
export function shellTools(options: ShellOptions): Tools {
  return { shellRun: shellRun(options) };
}
