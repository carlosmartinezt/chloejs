// Chloe as a central hub: shared skills, MCP server for external coding CLIs,
// and native agent-workflow-spec loading & execution.
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { tool } from "ai";
import { z } from "zod";

import { about, is } from "#chloe/ops/check";
import { answer, answers, work } from "./shared.ts";

{
  about("centralized skills in settings.skills");
  const { defineAgent } = await import("@chloejs/core");
  const { resolveAgent } = await import("#chloe/load/load");
  const { holdSettings, settings } = await import("#chloe/core/settings");
  const { ownFile } = await import("#chloe/services/selfService");

  const shared = await realpath(await mkdtemp(join(tmpdir(), "chloe-shared-skills-")));
  const folder = await realpath(await mkdtemp(join(tmpdir(), "chloe-agent-skills-")));
  await mkdir(join(shared, "deploy"), { recursive: true });
  await writeFile(join(shared, "deploy/SKILL.md"), "---\ndescription: How to deploy safely.\n---\nRun tests first.\n");
  await writeFile(join(shared, "tone.md"), "---\ndescription: Shared tone.\n---\nShared voice.\n");
  await mkdir(join(folder, "skills"), { recursive: true });
  await writeFile(join(folder, "skills/tone.md"), "---\ndescription: Agent tone.\n---\nAgent voice.\n");

  const before = {
    model: { key: settings.model.key, preferredRoute: settings.model.preferredRoute, gatewayUrl: settings.model.gatewayUrl, program: settings.model.program },
    email: settings.email,
    owner: settings.owner,
    skills: settings.skills,
  };
  holdSettings({ ...before, skills: [shared] });
  try {
    const agent = await resolveAgent(defineAgent({ id: "skilled", folder, model: "m", identity: "", purpose: "Hi." }));
    is("shared skills merge with the agent's own", agent.skills.map((s) => s.name).sort(), ["deploy", "tone"]);
    is("agent's own skill overrides a shared skill of the same name", agent.skills.find((s) => s.name === "tone")?.body.trim(), "Agent voice.");
    is("shared skill body is loaded", agent.skills.find((s) => s.name === "deploy")?.body.trim(), "Run tests first.");
    const readShared = await ownFile(agent, "skills/deploy/SKILL.md");
    is("ownFile reads shared skills through skills/...", readShared.content.includes("Run tests first."), true);
    const readOwn = await ownFile(agent, "skills/tone.md");
    is("ownFile prefers the agent's own skill file", readOwn.content.includes("Agent voice."), true);
  } finally {
    holdSettings(before);
    await rm(shared, { recursive: true, force: true });
    await rm(folder, { recursive: true, force: true });
  }
}

{
  about("MCP server exposes tools, skills, and jobs to external coding CLIs");
  const { defineAgent, defineJob } = await import("@chloejs/core");
  const { apiChannel } = await import("@chloejs/core/channels");
  const { resolveAgent } = await import("#chloe/load/load");
  const { serve } = await import("#chloe/serve/http");
  const { makeToken } = await import("#chloe/serve/tokens");

  const folder = await realpath(await mkdtemp(join(tmpdir(), "chloe-mcp-agent-")));
  await mkdir(join(folder, "skills"), { recursive: true });
  await writeFile(join(folder, "skills/unslop.md"), "---\ndescription: Make writing direct.\n---\nCut filler words.\n");

  const echo = Object.assign(
    tool({
      description: "Echo text back.",
      inputSchema: z.object({ text: z.string() }),
      execute: async ({ text }) => ({ echoed: text.toUpperCase() }),
    }),
    { title: "Echo", kind: "read" as const },
  );
  const pingJob = defineJob({
    id: "ping-job",
    description: "Says pong.",
    run: async (w) => await w.step("pong", () => "pong"),
  });

  const agent = await resolveAgent(
    defineAgent({
      id: "hub",
      folder,
      model: "m",
      identity: "Central hub",
      purpose: "Help.",
      tools: { echo },
      jobs: [pingJob],
      channels: { api: apiChannel() },
    }),
  );

  const agents = new Map([[agent.id, agent]]);
  const clock = {
    fire: (a: import("@chloejs/core").Agent, j: import("@chloejs/core").Job, input?: unknown, source?: string) => work({ agent: a, job: j, input, source }),
    running: () => [],
    stop: () => {},
  } as unknown as import("#chloe/core/clock").Clock;
  const server = serve({ host: "127.0.0.1", port: 0, agents: () => agents, clock, channels: () => [] });
  await new Promise<void>((done) => server.once("listening", done));
  const port = (server.address() as { port: number }).port;
  const at = `http://127.0.0.1:${port}`;
  const { secret: scopedSecret } = makeToken("codex", "hub");
  const { secret: anySecret } = makeToken("cli");

  const rpc = async (path: string, body: unknown, token = scopedSecret): Promise<{ status: number; body: any }> => {
    const res = await fetch(`${at}${path}`, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
      body: JSON.stringify(body),
    });
    return { status: res.status, body: res.status === 202 ? null : await res.json() };
  };

  try {
    is("GET /api/mcp returns 405 Method Not Allowed", (await fetch(`${at}/api/mcp`, { headers: { authorization: `Bearer ${scopedSecret}` } })).status, 405);
    is("unauthorized MCP call is rejected with 401", (await fetch(`${at}/api/mcp`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "ping" }) })).status, 401);

    const init = await rpc("/api/mcp", { jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18" } });
    is("initialize answers on /api/mcp with agent-scoped token", [init.status, init.body.result.serverInfo.name, init.body.result.protocolVersion], [200, "chloe-hub", "2025-06-18"]);

    const notif = await rpc("/api/mcp", { jsonrpc: "2.0", method: "notifications/initialized" });
    is("notification returns 202 Accepted with no body", [notif.status, notif.body], [202, null]);

    const wrongAgent = await rpc("/api/mcp?agent=other", { jsonrpc: "2.0", id: 2, method: "ping" }, scopedSecret);
    is("agent-scoped token rejects mismatched ?agent=", wrongAgent.status, 403);

    const listed = await rpc("/api/agents/hub/mcp", { jsonrpc: "2.0", id: 3, method: "tools/list" }, anySecret);
    const names = (listed.body.result.tools as { name: string }[]).map((t) => t.name);
    is("tools/list exposes agent tools, skills tools, and routine tools", [names.includes("echo"), names.includes("chloeListSkills"), names.includes("chloeReadSkill"), names.includes("chloeListRoutines"), names.includes("chloeRunRoutine")], [true, true, true, true, true]);
    is("tools/list never exposes selfWriteFile (changesAgent)", names.includes("selfWriteFile"), false);

    const filtered = await rpc("/api/mcp?tools=echo", { jsonrpc: "2.0", id: 4, method: "tools/list" });
    is("?tools= filters exposed tools", (filtered.body.result.tools as { name: string }[]).map((t) => t.name), ["echo"]);

    const called = await rpc("/api/mcp", { jsonrpc: "2.0", id: 5, method: "tools/call", params: { name: "echo", arguments: { text: "hello" } } });
    is("tools/call runs the tool and returns JSON text", [called.body.result.isError ?? false, JSON.parse(called.body.result.content[0].text)], [false, { echoed: "HELLO" }]);

    const badArgs = await rpc("/api/mcp", { jsonrpc: "2.0", id: 6, method: "tools/call", params: { name: "echo", arguments: { text: 123 } } });
    is("invalid arguments return isError: true", badArgs.body.result.isError, true);

    const resList = await rpc("/api/mcp", { jsonrpc: "2.0", id: 7, method: "resources/list" });
    is("resources/list exposes skills as chloe://skills/...", (resList.body.result.resources as { uri: string }[]).some((r) => r.uri === "chloe://skills/unslop"), true);

    const resRead = await rpc("/api/mcp", { jsonrpc: "2.0", id: 8, method: "resources/read", params: { uri: "chloe://skills/unslop" } });
    is("resources/read returns the skill body", resRead.body.result.contents[0].text.trim(), "Cut filler words.");

    const readSkillTool = await rpc("/api/mcp", { jsonrpc: "2.0", id: 9, method: "tools/call", params: { name: "chloeReadSkill", arguments: { name: "unslop" } } });
    is("chloeReadSkill returns the skill body", readSkillTool.body.result.content[0].text.trim(), "Cut filler words.");

    const runRoutineTool = await rpc("/api/mcp", { jsonrpc: "2.0", id: 10, method: "tools/call", params: { name: "chloeRunRoutine", arguments: { routine: "ping-job" } } });
    const runOut = JSON.parse(runRoutineTool.body.result.content[0].text);
    is("chloeRunRoutine executes the Chloe routine and returns its result", [runRoutineTool.body.result.isError ?? false, runOut.text], [false, "pong"]);
  } finally {
    clock.stop();
    server.close();
    await rm(folder, { recursive: true, force: true });
  }
}

{
  about("native agent-workflow-spec loading, LLM gate retries, and human-in-the-loop pause/resume");
  const { defineAgent } = await import("@chloejs/core");
  const { resolveAgent } = await import("#chloe/load/load");

  const root = await realpath(await mkdtemp(join(tmpdir(), "chloe-wf-test-")));
  const agentFolder = join(root, "agent");
  const wfDir = join(root, "workflows");
  const runsDir = join(root, "state-runs");
  const runnerFile = join(root, "mock-runner.mjs");
  await mkdir(agentFolder, { recursive: true });
  await mkdir(join(wfDir, "demo"), { recursive: true });
  await writeFile(join(wfDir, "demo/write.md"), "Return JSON with greeting and count.");

  // Self-contained fixture runner matching the agent-workflow-spec contract:
  // collect (code) -> draft (llm, fails gate once when count < 2, passes on retry) -> approve (code, needs_input then pass)
  await writeFile(
    runnerFile,
    `import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const runs = new Map();
const traces = new Map();

export async function loadWorkflows(dir) {
  return {
    demo: {
      name: "demo",
      description: "Demo workflow with LLM gate retry and escalation.",
      schedule: "15 8 * * *",
      timezone: "America/New_York",
      _baseDir: join(dir, "demo"),
      steps: [
        { id: "collect", outputFile: "input.json" },
        { id: "draft", prompt: "./write.md", inputFile: "input.json", outputFile: "draft.json", requiredFields: ["greeting", "count"] },
        { id: "approve", inputFile: "draft.json", outputFile: "done.json" },
      ],
    },
  };
}

export function startRun(wf, dryRun, config) {
  const runId = "run-demo-1";
  const runDir = join(config.runsDir, runId);
  mkdirSync(runDir, { recursive: true });
  const manifest = {
    runId, workflow: wf.name, status: "running", dryRun,
    currentStepIndex: 0, completedSteps: [], envelopes: {}, humanInputs: [],
  };
  runs.set(runId, manifest);
  traces.set(runId, { events: [] });
  return structuredClone(manifest);
}

export function loadManifest(_config, runId) {
  return structuredClone(runs.get(runId));
}

export async function advanceRun(wf, runId, config) {
  const m = runs.get(runId);
  const runDir = join(config.runsDir, runId);
  if (m.currentStepIndex === 0) {
    writeFileSync(join(runDir, "input.json"), JSON.stringify({ topic: process.env.WF_TOPIC ?? "news" }));
    m.envelopes.collect = { step: "collect", status: "pass", summary: "Collected input." };
    m.completedSteps.push("collect");
    m.currentStepIndex = 1;
    m.status = "waiting_for_llm";
    return structuredClone(m);
  }
  if (m.currentStepIndex === 2) {
    if (!m.humanInputs.length && !m.dryRun) {
      m.envelopes.approve = { step: "approve", status: "needs_input", summary: "Ready to publish.", nextAction: "Reply yes to publish." };
      m.status = "needs_input";
      return structuredClone(m);
    }
    const draft = JSON.parse(readFileSync(join(runDir, "draft.json"), "utf8"));
    let delivered = false;
    if (typeof config?.host?.sendEmail === "function") {
      const sent = await config.host.sendEmail({
        to: ["owner@example.com"],
        subject: "Demo " + draft.greeting,
        text: "Plain " + draft.greeting,
        html: "<p>" + draft.greeting + "</p>",
      });
      delivered = Boolean(sent?.sent);
    }
    writeFileSync(join(runDir, "done.json"), JSON.stringify({ ok: true, draft, delivered, approval: m.humanInputs[0]?.answer ?? "dry" }));
    m.envelopes.approve = { step: "approve", status: "pass", summary: "Published " + draft.greeting + (delivered ? " (sent)" : "") };
    m.completedSteps.push("approve");
    m.currentStepIndex = 3;
    m.status = "done";
    return structuredClone(m);
  }
  return structuredClone(m);
}

export async function verifyLlmGate(_wf, stepId, runId, config) {
  const m = runs.get(runId);
  const runDir = join(config.runsDir, runId);
  const draft = JSON.parse(readFileSync(join(runDir, "draft.json"), "utf8"));
  if (typeof draft.count !== "number" || draft.count < 2) {
    traces.get(runId).events.push({
      eventType: "gate.failed",
      stepId,
      detail: { checks: [{ name: "count", passed: false, detail: "count must be >= 2" }] },
    });
    process.exitCode = 1;
    return structuredClone(m);
  }
  m.envelopes[stepId] = { step: stepId, status: "pass", summary: "Draft passed." };
  m.completedSteps.push(stepId);
  m.currentStepIndex = 2;
  m.status = "running";
  return structuredClone(m);
}

export function recordHumanInput(_wf, runId, answer) {
  const m = runs.get(runId);
  m.humanInputs.push({ step: "approve", answer });
  m.status = "running";
  return structuredClone(m);
}

export function getRunTrace(_config, runId) {
  return traces.get(runId) ?? null;
}
`,
  );

  const agent = await resolveAgent(
    defineAgent({
      id: "wf-agent",
      folder: agentFolder,
      model: "m",
      identity: "Routine host",
      purpose: "Run routines.",
      routines: [
        {
          dir: wfDir,
          runsDir,
          runner: runnerFile,
          env: { WF_TOPIC: "finance" },
        },
      ],
    }),
  );

  const job = agent.jobs.find((j) => j.id === "demo");
  is("routine is loaded with schedule and timezone", [job?.id, job?.cron, job?.timezone], ["demo", "15 8 * * *", "America/New_York"]);

  // First model output fails gate (count: 1); second passes (count: 3).
  answers.push(
    JSON.stringify({ greeting: "hello", count: 1 }),
    JSON.stringify({ greeting: "hello", count: 3 }),
  );
  const paused = await work({ agent, job: job!, source: "test" });
  is("routine pauses cleanly in Chloe work.ask on needs_input", [paused.parked, process.exitCode ?? 0], [true, 0]);

  const finished = await answer(paused.runId, "yes", new Map([[agent.id, agent]]));
  is("resuming delivers human input, finishes routine, and injects connected host.sendEmail", [finished?.parked, finished?.reply], [false, "Published hello (sent)"]);
  is("run artifacts stay in runsDir outside source dir", [existsSync(join(runsDir, "run-demo-1", "done.json")), existsSync(join(wfDir, "run-demo-1"))], [true, false]);

  await rm(root, { recursive: true, force: true });
}

// Real agent-workflow-spec YAML + SQLite trace integration test when checked out alongside chloejs.
const realSpecRunner = "/home/carlos/workspace/agent-workflow-spec/src/index.mjs";
if (existsSync(realSpecRunner)) {
  about("runs a real workflow.yaml with agent-workflow-spec end to end");
  const { defineAgent } = await import("@chloejs/core");
  const { resolveAgent } = await import("#chloe/load/load");
  const root = await realpath(await mkdtemp(join(tmpdir(), "chloe-real-spec-")));
  const agentFolder = join(root, "agent");
  const wfDir = join(root, "workflows");
  const runsDir = join(root, "runs");
  await mkdir(agentFolder, { recursive: true });
  await mkdir(join(wfDir, "digest"), { recursive: true });
  await writeFile(
    join(wfDir, "digest/workflow.yaml"),
    `name: digest
description: Real YAML workflow run through Chloe
schedule: "30 7 * * *"
timezone: America/New_York
steps:
  - id: collect
    run: ./steps.mjs#collect
    output: data.json
    required: [items]
  - id: summarize
    prompt: ./write.md
    input: data.json
    output: summary.json
    required: [headline]
  - id: finish
    run: ./steps.mjs#finish
    input: summary.json
    output: final.json
    required: [ok]
`,
  );
  await writeFile(join(wfDir, "digest/write.md"), "Return JSON with a headline string.");
  await writeFile(
    join(wfDir, "digest/steps.mjs"),
    `export async function collect(ctx) {
  ctx.writeArtifact("data.json", { items: ["alpha", "beta"] });
  return { status: "pass", summary: "Collected 2 items.", data: {}, evidence: [] };
}
export async function finish(ctx) {
  const { headline } = ctx.readArtifact("summary.json");
  ctx.writeArtifact("final.json", { ok: true, headline });
  return { status: "pass", summary: "Finished: " + headline, data: {}, evidence: [] };
}
`,
  );
  try {
    const agent = await resolveAgent(
      defineAgent({
        id: "spec-host",
        folder: agentFolder,
        model: "m",
        identity: "Spec host",
        purpose: "Run real spec workflows.",
        routines: [{ dir: wfDir, runsDir, runner: realSpecRunner }],
      }),
    );
    const job = agent.jobs.find((j) => j.id === "digest");
    is("real workflow.yaml loads with schedule and timezone", [job?.id, job?.cron, job?.timezone], ["digest", "30 7 * * *", "America/New_York"]);
    answers.push(JSON.stringify({ headline: "Morning Digest" }));
    const res = await work({ agent, job: job!, source: "test" });
    is("real agent-workflow-spec run finishes end to end", [res.parked, res.reply, existsSync(join(runsDir, "traces.sqlite"))], [false, "Finished: Morning Digest", true]);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}
