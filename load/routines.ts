// Native agent-workflow-spec routine loader for Chloe: mounts external workflow
// directories (such as /home/carlos/workspace/automations-at-home/workflows)
// as first-class Chloe routines — keeping their cron schedules, deterministic
// code steps, LLM prompt steps (run through Chloe's model & cost tracker),
// gates, and human-in-the-loop escalations (routed through Chloe's channels).
//
// Injects Chloe's connected host capabilities (`ctx.config.host.sendEmail`) so
// routine code owns its own delivery logic while staying credential-free.
// Always loads the actual `agent-workflow-spec` / `agent-workflow` runner from
// the routine repository or host project so Chloe stays in sync with the spec.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

import { z } from "zod";

import { inTrial } from "#chloe/core/current";
import { ROOT, STATE } from "#chloe/core/paths";
import { settings } from "#chloe/core/settings";
import { deliverEmail, type SendingProvider } from "#chloe/services/emailService";
import { defineRoutine, type RoutineConfig } from "./job.ts";

/** Subset of the `agent-workflow-spec` runtime API that Chloe calls. */
interface WorkflowRunnerApi {
  loadWorkflows(dir?: string): Promise<Record<string, ExternalWorkflow>>;
  startRun(wf: ExternalWorkflow, dryRun: boolean, config?: Record<string, unknown>): ExternalManifest;
  advanceRun(wf: ExternalWorkflow, runId: string, config?: Record<string, unknown>): Promise<ExternalManifest>;
  verifyLlmGate(wf: ExternalWorkflow, stepId: string, runId: string, config?: Record<string, unknown>): Promise<ExternalManifest>;
  recordHumanInput(wf: ExternalWorkflow, runId: string, answer: string, config?: Record<string, unknown>): ExternalManifest;
  loadManifest(config: Record<string, unknown>, runId: string): ExternalManifest;
  getRunTrace?(config: Record<string, unknown>, runId: string): { events?: { eventType: string; stepId?: string | null; detail?: unknown }[] } | null;
}

interface ExternalStep {
  id: string;
  description?: string;
  prompt?: string;
  promptFile?: string;
  inputFile?: string;
  outputFile?: string;
  requiredFields?: string[];
}

interface ExternalWorkflow {
  name: string;
  description?: string;
  schedule?: string;
  timezone?: string;
  triggers?: { type: string; cron?: string; timezone?: string }[];
  steps: ExternalStep[];
  _baseDir?: string;
  _sourceFile?: string;
}

interface ExternalEnvelope {
  step: string;
  status: "pass" | "fail" | "needs_input";
  summary: string;
  data?: unknown;
  evidence?: string[];
  nextAction?: string;
}

/** The run manifest saved by an external agent-workflow-spec routine. */
export interface ExternalManifest {
  runId: string;
  workflow: string;
  status: "running" | "waiting_for_llm" | "needs_input" | "done" | "failed";
  dryRun: boolean;
  currentStepIndex: number;
  completedSteps: string[];
  envelopes: Record<string, ExternalEnvelope>;
}

/** What an external routine run returns when it finishes cleanly. */
export interface RoutineResult {
  routine: string;
  runId: string;
  runDir: string;
  dryRun: boolean;
  completedSteps: string[];
  summary: string;
  manifest: ExternalManifest;
}

/** Connected host capabilities handed to external routine steps as `ctx.config.host`. */
export interface ConnectedHost {
  sendEmail(message: {
    from?: string;
    to: string[];
    subject: string;
    text: string;
    html?: string;
    provider?: SendingProvider;
  }): Promise<{ sent: boolean; held?: true; id?: string; subject: string }>;
}

/**
 * A folder of `agent-workflow-spec` routines to include in an agent's
 * `routines` list. Give a path string (like `"/home/carlos/workspace/automations-at-home/workflows"`)
 * or an options object.
 */
export type RoutineSource =
  | string
  | {
      /** Path to the routines/workflows directory (absolute, `~/...`, or relative to the agent's folder). */
      dir: string;
      /**
       * Where run artifacts and `traces.sqlite` are written.
       * Default: `${STATE}/routines/${agentId}`, keeping runtime state outside source repos.
       */
      runsDir?: string;
      /** Only load routines with these names. Default: every routine in `dir`. */
      only?: string[];
      /** Default dry-run flag when not passed as a routine argument. Default: false (true in Chloe trial runs). */
      dryRun?: boolean;
      /** Environment variables set while running this routine's code steps (restored afterwards). */
      env?: Record<string, string | undefined>;
      /** Optional path to the `agent-workflow-spec` / `agent-workflow` module entry point. */
      runner?: string;
    };

/** Whether an entry in `agent.routines` is a `RoutineSource` (path or `{ dir }`) rather than a code/markdown routine. */
export function isRoutineSource(entry: unknown): entry is RoutineSource {
  return typeof entry === "string" || (Boolean(entry) && typeof entry === "object" && "dir" in (entry as object) && typeof (entry as { dir?: unknown }).dir === "string");
}

/** Locates the `agent-workflow-spec` / `agent-workflow` runner module from the routine repo or host project. */
async function resolveRunner(workflowsDir: string, explicit?: string): Promise<WorkflowRunnerApi> {
  const candidates: string[] = [];
  if (explicit) candidates.push(explicit);

  let current = resolve(workflowsDir);
  while (true) {
    for (const pkg of ["agent-workflow-spec", "agent-workflow"]) {
      candidates.push(join(current, "node_modules", pkg, "src", "index.mjs"));
      candidates.push(join(current, "node_modules", pkg, "index.mjs"));
    }
    const parent = dirname(current);
    if (parent === current) break;
    current = parent;
  }

  for (const pkg of ["agent-workflow-spec", "agent-workflow"]) {
    candidates.push(join(ROOT, "node_modules", pkg, "src", "index.mjs"));
  }

  for (const file of candidates) {
    if (existsSync(file)) {
      return (await import(pathToFileURL(file).href)) as WorkflowRunnerApi;
    }
  }

  for (const spec of ["agent-workflow-spec", "agent-workflow"]) {
    try {
      return (await import(spec)) as WorkflowRunnerApi;
    } catch {
      // Try next package name.
    }
  }

  throw new Error(
    `Could not find agent-workflow-spec (or agent-workflow) for ${workflowsDir}. ` +
      `Run \`npm ci\` in that repository or install agent-workflow-spec.`,
  );
}

/** Runs `fn` with temporary env overrides and restores `process.exitCode` so CLI runners never taint Chloe's process. */
async function isolated<T>(env: Record<string, string | undefined> | undefined, fn: () => Promise<T> | T): Promise<T> {
  const prevExit = process.exitCode;
  const saved = new Map<string, string | undefined>();
  if (env) {
    for (const [k, v] of Object.entries(env)) {
      saved.set(k, process.env[k]);
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  }
  try {
    return await fn();
  } finally {
    process.exitCode = prevExit;
    for (const [k, v] of saved.entries()) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  }
}

function resolvePromptFile(wf: ExternalWorkflow, step: ExternalStep, workflowsDir: string): string {
  const raw = step.prompt ?? step.promptFile;
  if (!raw) throw new Error(`Routine ${wf.name}, step ${step.id} has no prompt file.`);
  if (wf._baseDir) {
    const local = resolve(wf._baseDir, raw);
    if (existsSync(local)) return local;
  }
  return resolve(workflowsDir, raw);
}

function outputSchemaFor(step: ExternalStep): z.ZodType {
  if (step.requiredFields?.length) {
    const shape: Record<string, z.ZodType> = {};
    for (const field of step.requiredFields) shape[field] = z.unknown();
    return z.object(shape).passthrough();
  }
  return z.record(z.string(), z.unknown());
}

function scheduleOf(wf: ExternalWorkflow): { cron?: string; timezone: string } {
  const scheduled = wf.triggers?.find((t) => t.type === "schedule" && t.cron);
  return {
    cron: wf.schedule ?? scheduled?.cron,
    timezone: wf.timezone ?? scheduled?.timezone ?? "UTC",
  };
}

function lastGateFailure(runner: WorkflowRunnerApi, cfg: Record<string, unknown>, runId: string, stepId: string): string {
  try {
    const trace = runner.getRunTrace?.(cfg, runId);
    const failed = [...(trace?.events ?? [])].reverse().find((e) => e.eventType === "gate.failed" && e.stepId === stepId);
    const checks = (failed?.detail as { checks?: { name: string; passed: boolean; detail: string }[] } | undefined)?.checks;
    if (checks?.length) {
      return checks
        .filter((c) => !c.passed)
        .map((c) => `${c.name}: ${c.detail}`)
        .join("; ");
    }
  } catch {
    // Fall back to generic message.
  }
  return `Gate check failed for step ${stepId}.`;
}

function connectedHost(): ConnectedHost {
  return {
    sendEmail: async (message) => {
      const from =
        message.from ||
        (settings.ownerEmail
          ? settings.ownerName
            ? `${settings.ownerName} <${settings.ownerEmail}>`
            : settings.ownerEmail
          : "Chloe <noreply@localhost>");
      return await deliverEmail({ from, to: message.to, html: message.html }, message.subject, message.text, message.provider);
    },
  };
}

const RoutineArgs = z.object({
  dryRun: z.coerce.boolean().optional(),
});

/**
 * Loads every `agent-workflow-spec` routine in `source` as a Chloe `RoutineConfig`.
 * The source repository is never copied or cloned: Chloe reads routines in
 * place, injects its connected host (`ctx.config.host`), and writes run
 * artifacts + traces under `runsDir` (by default `STATE/routines/<agentId>`).
 */
export async function loadRoutines(
  source: RoutineSource,
  options: { agentId?: string; baseDir?: string; expandPath?: (raw: string) => string } = {},
): Promise<RoutineConfig<any, any, any>[]> {
  const spec = typeof source === "string" ? { dir: source } : source;
  const expand = options.expandPath ?? ((p: string) => resolve(options.baseDir ?? ROOT, p));
  const resolvedDir = expand(spec.dir);
  const runner = await resolveRunner(resolvedDir, spec.runner ? expand(spec.runner) : undefined);
  const loaded = await runner.loadWorkflows(resolvedDir);
  const only = spec.only?.length ? new Set(spec.only) : undefined;
  const agentId = options.agentId ?? "chloe";
  const resolvedRunsDir = spec.runsDir ? expand(spec.runsDir) : join(STATE, "routines", agentId);

  const routines: RoutineConfig<any, any, any>[] = [];

  for (const wf of Object.values(loaded)) {
    if (only && !only.has(wf.name)) continue;
    const { cron, timezone } = scheduleOf(wf);

    const sourceFile = wf._sourceFile ?? join(resolvedDir, wf.name, "workflow.yaml");
    routines.push(
      defineRoutine({
        id: wf.name,
        description: wf.description || `Run routine ${wf.name}`,
        ...(cron && { cron }),
        timezone,
        sourceFile: existsSync(sourceFile) ? sourceFile : undefined,
        args: RoutineArgs,
        run: async (work) => {
          const dryRun = work.args.dryRun ?? spec.dryRun ?? inTrial();
          const trigger = work.input.from ? "manual" : "scheduled";
          const cfg: Record<string, unknown> = {
            project: agentId,
            workflowsDir: resolvedDir,
            runsDir: resolvedRunsDir,
            trigger,
            runner: "chloe",
            host: connectedHost(),
            traceStore: { type: "sqlite", path: join(resolvedRunsDir, "traces.sqlite") },
          };

          // Always starts at step 0; on resume after work.ask(), Chloe replays
          // the cached manifest from step 0 without calling startRun() again.
          let manifest: ExternalManifest = await work.step(`start ${wf.name}`, async () =>
            isolated(spec.env, () => runner.startRun(wf, dryRun, cfg)),
          );
          const wfRunId = manifest.runId;
          const runDir = join(resolvedRunsDir, wfRunId);
          let guard = 0;

          while (manifest.status !== "done" && manifest.status !== "failed") {
            if (++guard > wf.steps.length * 6 + 10) {
              throw new Error(`Routine ${wf.name} exceeded step guard without finishing.`);
            }

            const current = wf.steps[manifest.currentStepIndex];

            if (manifest.status === "running") {
              const label = current ? `run ${current.id}` : "advance";
              manifest = await work.step(label, async () =>
                isolated(spec.env, () => runner.advanceRun(wf, wfRunId, cfg)),
              );
              continue;
            }

            if (manifest.status === "waiting_for_llm") {
              if (!current) throw new Error(`Routine ${wf.name} is waiting for an LLM step that does not exist.`);
              const promptPath = resolvePromptFile(wf, current, resolvedDir);
              const instructions = readFileSync(promptPath, "utf8");
              const inputText =
                current.inputFile && existsSync(join(runDir, current.inputFile))
                  ? readFileSync(join(runDir, current.inputFile), "utf8")
                  : "";
              const schema = outputSchemaFor(current);

              let lastFailure = "";
              for (let attempt = 1; attempt <= 3; attempt++) {
                const parts: string[] = [];
                if (inputText) {
                  parts.push(`Input artifact (${current.inputFile}):\n${inputText}`);
                } else {
                  parts.push(`Complete step "${current.id}" for routine "${wf.name}".`);
                }
                if (lastFailure) {
                  parts.push(`Previous output failed the deterministic gate: ${lastFailure}\nFix these issues and return valid JSON.`);
                }

                const answer = await work.model(`${current.id}${attempt > 1 ? ` (retry ${attempt})` : ""}`, {
                  instructions,
                  prompt: parts.join("\n\n"),
                  output: schema,
                });

                manifest = await work.step(`gate ${current.id}${attempt > 1 ? ` (${attempt})` : ""}`, async () =>
                  isolated(spec.env, async () => {
                    if (current.outputFile) {
                      mkdirSync(runDir, { recursive: true });
                      writeFileSync(join(runDir, current.outputFile), JSON.stringify(answer, null, 2) + "\n");
                    }
                    return await runner.verifyLlmGate(wf, current.id, wfRunId, cfg);
                  }),
                );

                if (manifest.completedSteps.includes(current.id) || manifest.status !== "waiting_for_llm") {
                  lastFailure = "";
                  break;
                }
                lastFailure = lastGateFailure(runner, cfg, wfRunId, current.id);
              }

              if (lastFailure) {
                throw new Error(`Routine ${wf.name} step "${current.id}" failed gate after 3 attempts: ${lastFailure}`);
              }
              continue;
            }

            if (manifest.status === "needs_input") {
              if (!current) throw new Error(`Routine ${wf.name} asked for input on a missing step.`);
              const pause = manifest.envelopes[current.id];
              const question =
                [pause?.summary, pause?.nextAction].filter(Boolean).join("\n\n") ||
                `Routine ${wf.name} needs your input on step ${current.id}.`;
              const reply = await work.ask(`ask ${current.id}`, {
                question,
                answer: z.string().min(1),
              });
              manifest = await work.step(`record input ${current.id}`, async () =>
                isolated(spec.env, () => runner.recordHumanInput(wf, wfRunId, reply, cfg)),
              );
              continue;
            }
          }

          if (manifest.status === "failed") {
            const failedStep = wf.steps[manifest.currentStepIndex];
            const env = failedStep ? manifest.envelopes[failedStep.id] : undefined;
            const detail = [env?.summary, ...(env?.evidence ?? [])].filter(Boolean).join(" — ");
            throw new Error(`Routine ${wf.name} failed at step "${failedStep?.id ?? "unknown"}": ${detail || "unknown error"}`);
          }

          const lastStep = wf.steps[wf.steps.length - 1];
          const lastSummary =
            (lastStep && manifest.envelopes[lastStep.id]?.summary) ||
            `Completed ${wf.name} (${manifest.completedSteps.join(" -> ")}).`;
          const result: RoutineResult = {
            routine: wf.name,
            runId: wfRunId,
            runDir,
            dryRun,
            completedSteps: manifest.completedSteps,
            summary: lastSummary,
            manifest,
          };
          return result;
        },
        response: (result: RoutineResult) => result.summary,
      }),
    );
  }

  return routines;
}
