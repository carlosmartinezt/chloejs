// Chloe as an MCP server (JSON-RPC 2.0, Streamable HTTP): exposes an agent's
// connections, tools, centralized skills, and runnable jobs/workflows to any
// external coding CLI (Claude Code, Codex, Gemini/Antigravity, etc.) so
// credentials and skills are configured once in Chloe and reused everywhere.
import { randomUUID } from "node:crypto";

import { asOwner } from "#chloe/core/person";
import type { Agent, Job } from "#chloe/load/load";
import { check, describe, run, type ChloeTool, type ToolContext } from "#chloe/model/tool";
import { afterRun, beforeRun } from "#chloe/services/historyService";

const DEFAULT_PROTOCOL = "2025-06-18";

interface JsonRpcRequest {
  jsonrpc?: string;
  id?: string | number | null;
  method?: string;
  params?: Record<string, unknown>;
}

export interface JsonRpcResponse {
  jsonrpc: "2.0";
  id: string | number | null;
  result?: unknown;
  error?: { code: number; message: string; data?: unknown };
}

export interface McpOptions {
  /** Optional allowlist of tool names (e.g. from `?tools=emailReadMail,memoryReadFile`). */
  tools?: string[];
  /** Runs one of the agent's jobs/workflows by id when called via `chloeRunJob`. */
  runJob?: (agent: Agent, job: Job, args: Record<string, unknown>, signal?: AbortSignal) => Promise<unknown>;
  signal?: AbortSignal;
}

/** Whether a tool on `agent` should be exposed over MCP. Tools that rewrite Chloe's own code stay off MCP. */
function exposedTools(agent: Agent, filter?: string[]): Record<string, ChloeTool> {
  const allow = filter?.length ? new Set(filter) : undefined;
  const out: Record<string, ChloeTool> = {};
  for (const [name, one] of Object.entries(agent.tools ?? {})) {
    if (one.changesAgent || one.endsReply) continue;
    if (allow && !allow.has(name)) continue;
    out[name] = one;
  }
  return out;
}

function runnableJobs(agent: Agent): Job[] {
  return agent.jobs.filter((one) => !one.channels);
}

interface McpToolDef {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
}

function builtInTools(agent: Agent, filter?: string[]): McpToolDef[] {
  const allow = filter?.length ? new Set(filter) : undefined;
  const list: McpToolDef[] = [];
  if (agent.skills.length > 0) {
    list.push(
      {
        name: "chloeListSkills",
        description: "List the centralized skills available on this Chloe agent (name, description, and path).",
        inputSchema: { type: "object", properties: {}, additionalProperties: false },
      },
      {
        name: "chloeReadSkill",
        description: "Read the full instructions of one skill by name.",
        inputSchema: {
          type: "object",
          properties: { name: { type: "string", description: "Skill name from chloeListSkills." } },
          required: ["name"],
          additionalProperties: false,
        },
      },
    );
  }
  if (runnableJobs(agent).length > 0) {
    list.push(
      {
        name: "chloeListJobs",
        description: "List the jobs and workflows configured on this Chloe agent.",
        inputSchema: { type: "object", properties: {}, additionalProperties: false },
      },
      {
        name: "chloeRunJob",
        description: "Run one of this Chloe agent's jobs or workflows by id.",
        inputSchema: {
          type: "object",
          properties: {
            job: { type: "string", description: "Job or workflow id from chloeListJobs." },
            args: { type: "object", description: "Optional arguments for the job (e.g. { dryRun: true })." },
          },
          required: ["job"],
          additionalProperties: false,
        },
      },
    );
  }
  return allow ? list.filter((one) => allow.has(one.name)) : list;
}

function formatOutput(value: unknown): string {
  if (typeof value === "string") return value;
  if (value === undefined) return "ok";
  try {
    return JSON.stringify(value, null, 2);
  } catch {
    return String(value);
  }
}

function ok(id: string | number | null, result: unknown): JsonRpcResponse {
  return { jsonrpc: "2.0", id, result };
}

function fail(id: string | number | null, code: number, message: string): JsonRpcResponse {
  return { jsonrpc: "2.0", id, error: { code, message } };
}

/**
 * Handles one MCP JSON-RPC 2.0 message for `agent`.
 * Returns `null` for notifications (messages without an `id`), which HTTP maps to `202 Accepted`.
 */
export async function handleMcp(agent: Agent, message: unknown, options: McpOptions = {}): Promise<JsonRpcResponse | null> {
  if (!message || typeof message !== "object" || Array.isArray(message)) {
    return fail(null, -32600, "Invalid Request: expected a JSON-RPC object.");
  }
  const req = message as JsonRpcRequest;
  const hasId = req.id !== undefined;
  const id = hasId ? (req.id ?? null) : null;
  const method = typeof req.method === "string" ? req.method : "";
  if (!method) return hasId ? fail(id, -32600, "Invalid Request: missing method.") : null;

  // Notifications carry no id and expect no JSON-RPC response body.
  if (!hasId) return null;

  if (method === "initialize") {
    const requested = typeof req.params?.protocolVersion === "string" ? req.params.protocolVersion : DEFAULT_PROTOCOL;
    return ok(id, {
      protocolVersion: requested,
      capabilities: {
        tools: {},
        ...(agent.skills.length > 0 ? { resources: {} } : {}),
      },
      serverInfo: { name: `chloe-${agent.id}`, version: "1.0.0" },
    });
  }

  if (method === "ping") return ok(id, {});

  if (method === "tools/list") {
    const agentTools = exposedTools(agent, options.tools);
    const described = await Promise.all(
      Object.entries(agentTools).map(async ([name, one]) => {
        const spec = await describe(name, one);
        return { name: spec.name, description: spec.description, inputSchema: spec.parameters };
      }),
    );
    const builtins = builtInTools(agent, options.tools).filter((one) => !(one.name in agentTools));
    return ok(id, { tools: [...described, ...builtins] });
  }

  if (method === "resources/list") {
    return ok(id, {
      resources: agent.skills.map((skill) => ({
        uri: `chloe://skills/${encodeURIComponent(skill.name)}`,
        name: skill.name,
        ...(skill.description && { description: skill.description }),
        mimeType: "text/markdown",
      })),
    });
  }

  if (method === "resources/read") {
    const uri = typeof req.params?.uri === "string" ? req.params.uri : "";
    if (!uri.startsWith("chloe://skills/")) {
      return fail(id, -32602, `Unknown resource URI: ${JSON.stringify(uri)}.`);
    }
    const name = decodeURIComponent(uri.slice("chloe://skills/".length));
    const skill = agent.skills.find((one) => one.name === name);
    if (!skill) return fail(id, -32602, `No skill named ${JSON.stringify(name)}.`);
    return ok(id, {
      contents: [{ uri, mimeType: "text/markdown", text: skill.body }],
    });
  }

  if (method === "tools/call") {
    const name = typeof req.params?.name === "string" ? req.params.name : "";
    const args = (req.params?.arguments ?? {}) as Record<string, unknown>;
    if (!name) return fail(id, -32602, "tools/call requires params.name.");

    const agentTools = exposedTools(agent, options.tools);
    const builtins = builtInTools(agent, options.tools);

    if (name in agentTools) {
      const tool = agentTools[name];
      const checked = await check(tool, args);
      if (!checked.ok) {
        return ok(id, { content: [{ type: "text", text: `Invalid arguments for ${name}: ${checked.why}` }], isError: true });
      }
      const context: ToolContext = {
        agent: { id: agent.id, folder: agent.folder, memory: agent.memory },
      };
      const callId = randomUUID();
      const eachRun = agent.memory.commit === "each run";
      if (eachRun) await beforeRun(agent, callId).catch(() => undefined);
      try {
        const output = await asOwner(() => run(tool, checked.value, callId, context, options.signal));
        if (eachRun) await afterRun(agent, callId, { source: "mcp", summary: name }).catch(() => undefined);
        return ok(id, { content: [{ type: "text", text: formatOutput(output) }] });
      } catch (error) {
        const text = error instanceof Error ? error.message : String(error);
        return ok(id, { content: [{ type: "text", text }], isError: true });
      }
    }

    if (builtins.some((one) => one.name === name)) {
      try {
        if (name === "chloeListSkills") {
          return ok(id, {
            content: [
              {
                type: "text",
                text: formatOutput({
                  skills: agent.skills.map((s) => ({ name: s.name, description: s.description, file: s.file })),
                }),
              },
            ],
          });
        }
        if (name === "chloeReadSkill") {
          const skillName = typeof args.name === "string" ? args.name.trim() : "";
          const skill = agent.skills.find((s) => s.name === skillName);
          if (!skill) {
            return ok(id, { content: [{ type: "text", text: `No skill called ${JSON.stringify(skillName)}.` }], isError: true });
          }
          return ok(id, {
            content: [{ type: "text", text: skill.body }],
          });
        }
        if (name === "chloeListJobs") {
          return ok(id, {
            content: [
              {
                type: "text",
                text: formatOutput({
                  jobs: runnableJobs(agent).map((j) => ({
                    id: j.id,
                    description: j.description ?? "",
                    ...(j.cron && { cron: j.cron, timezone: j.timezone }),
                  })),
                }),
              },
            ],
          });
        }
        if (name === "chloeRunJob") {
          const jobId = typeof args.job === "string" ? args.job.trim() : "";
          const job = runnableJobs(agent).find((j) => j.id === jobId);
          if (!job) {
            return ok(id, { content: [{ type: "text", text: `No job called ${JSON.stringify(jobId)}.` }], isError: true });
          }
          if (!options.runJob) {
            return ok(id, { content: [{ type: "text", text: "Job execution is not available on this MCP endpoint." }], isError: true });
          }
          const jobArgs = args.args && typeof args.args === "object" && !Array.isArray(args.args) ? (args.args as Record<string, unknown>) : {};
          const result = await options.runJob(agent, job, jobArgs, options.signal);
          return ok(id, { content: [{ type: "text", text: formatOutput(result) }] });
        }
      } catch (error) {
        const text = error instanceof Error ? error.message : String(error);
        return ok(id, { content: [{ type: "text", text }], isError: true });
      }
    }

    return ok(id, { content: [{ type: "text", text: `Unknown tool: ${name}` }], isError: true });
  }

  return fail(id, -32601, `Method not found: ${method}`);
}
