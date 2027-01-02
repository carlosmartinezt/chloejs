// The subscriptions' routes: which one a model goes by, and reading a reply
// from each program. Every program is a stand-in.

import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { about, failed, is } from "#chloe/ops/check";
import { agentFor, answers, codeJob, db, gatewayUrl } from "#chloe/ops/test/shared";

{
  about("reading a reply from a cli");
  // Reaching into the package by path rather than through "@chloejs/core": reading the
  // CLI's replies is the runtime's own business, and this case should move in
  // with it the day chloe becomes its own repo.
  const { readReply } = await import("./cli.ts");

  is("plain words are an answer", readReply("The site is up.").call, undefined);
  const tagged = readReply(
    'Let me look.\n<invoke name="memoryReadFile">\n<parameter name="path">2026</parameter>\n<parameter name="limit">5</parameter>\n</invoke>\n</invoke>\n<invoke name="memoryReadFile">',
    [{ name: "memoryReadFile", description: "", parameters: { type: "object", properties: { path: { type: "string" }, limit: { type: "number" } } } }],
  );
  is("the tag form Claude is trained on is a request too", tagged.call?.function.name, "memoryReadFile");
  is("its values follow the tool's schema", tagged.call?.function.arguments, '{"path":"2026","limit":5}');
  is("and what came before it is what it said", tagged.said, "Let me look.");
  is(
    "an object on its own is a request",
    readReply('{"tool": "check_site", "arguments": {"url": "x"}}').call?.function.name,
    "check_site",
  );
  is(
    "narration before it is kept, not thrown away",
    readReply('Let me look first.\n\n{"tool": "check_site", "arguments": {}}').said,
    "Let me look first.",
  );
  is(
    "and the request still comes through",
    readReply('Let me look first.\n\n{"tool": "check_site", "arguments": {}}').call?.function.arguments,
    "{}",
  );
  is(
    "a fence around it is not a failure",
    readReply('Checking.\n\n```json\n{"tool": "check_site", "arguments": {}}\n```').call?.function.name,
    "check_site",
  );
  is(
    "writing about a tool is not asking for one",
    readReply('You would send {"tool": "check_site"} to ask for it, but I cannot.').call,
    undefined,
  );
  is("an object that is not a request is left as words", readReply('{"note": "not a tool"}').call, undefined);
  is(
    "missing arguments become none rather than nothing",
    readReply('{"tool": "disk_report"}').call?.function.arguments,
    "{}",
  );

  const several = readReply(
    'Reading both.\n{"tool": "memoryReadFile", "arguments": {"path": "a.html"}}\n{"tool": "memorySearchFiles", "arguments": {"query": "citi"}}',
  );
  is("several requests, one a line, are all read, in order", several.calls.map((c) => c.function.name), ["memoryReadFile", "memorySearchFiles"]);
  is("and what came before them is what it said", several.said, "Reading both.");
  is("the first is still the one call for a caller that takes one", several.call?.function.name, "memoryReadFile");
  is(
    "a request over several lines counts as one of them",
    readReply('{"tool": "a", "arguments": {}}\n{\n  "tool": "b",\n  "arguments": {"x": 1}\n}').calls.map((c) => c.function.arguments),
    ["{}", '{"x":1}'],
  );
  is(
    "the same request written twice runs once",
    readReply('{"tool": "a", "arguments": {"p": 1}}\n{"tool": "a", "arguments": {"p": 1}}').calls.length,
    1,
  );
  is(
    "several inside one fence are read too",
    readReply('Checking.\n```json\n{"tool": "a", "arguments": {}}\n{"tool": "b", "arguments": {}}\n```').calls.length,
    2,
  );
  is(
    "an object in the middle of the words is not a request",
    readReply('{"tool": "a", "arguments": {}}\nthen I will see.\n{"tool": "b", "arguments": {}}').calls.map((c) => c.function.name),
    ["b"],
  );
  is("plain words ask for nothing", readReply("All fine.").calls, []);

  // A Telegram run ended by sending the user `memoryListFiles with {"path":"01_projects"}`:
  // the transcript showed past calls in another shape, and the model copied it.
  const { asText } = await import("./cli.ts");
  const memoryListFiles = [{ name: "memoryListFiles", description: "", parameters: { type: "object", properties: { path: { type: "string" } } } }];
  const { transcript } = asText({
    tools: memoryListFiles,
    messages: [
      { role: "user", content: "add a note" },
      {
        role: "assistant",
        content: "",
        tool_calls: [{ id: "1", type: "function", function: { name: "memoryListFiles", arguments: '{"path":"02_areas"}' } }],
      },
      { role: "tool", tool_call_id: "1", content: "[]" },
    ],
  });
  const shown = transcript.split("\n").find((line) => line.includes("memoryListFiles"));
  is("a past call is shown in the shape the rules ask for", shown, '{"tool":"memoryListFiles","arguments":{"path":"02_areas"}}');
  is("a single result keeps its plain heading", transcript.includes("[result]\n[]"), true);
  const both = asText({
    messages: [
      { role: "user", content: "look" },
      {
        role: "assistant",
        content: "",
        tool_calls: [
          { id: "1", type: "function", function: { name: "memoryListFiles", arguments: "{}" } },
          { id: "2", type: "function", function: { name: "memorySearchFiles", arguments: '{"query":"citi"}' } },
        ],
      },
      { role: "tool", tool_call_id: "1", content: "[a]" },
      { role: "tool", tool_call_id: "2", content: "[b]" },
    ],
  }).transcript;
  const listed = asText({
    native: "mcp__chloe__",
    tools: memoryListFiles,
    messages: [
      { role: "system", content: "Use `memoryListFiles` first." },
      { role: "user", content: "look" },
      {
        role: "assistant",
        content: "",
        tool_calls: [
          { id: "1", type: "function", function: { name: "memoryListFiles", arguments: "{}" } },
          { id: "2", type: "function", function: { name: "memoryEditFile", arguments: JSON.stringify({ path: "notes.html", old: "a".repeat(80), new: "b\nc" }) } },
          { id: "3", type: "function", function: { name: "memorySearchFiles", arguments: '{"words":"Carlos & Jenny","limit":5}' } },
          { id: "4", type: "function", function: { name: "shellRun", arguments: JSON.stringify({ command: "grep -rn 'GA4_PROPERTY' docs ops\nls /var/log/caddy | grep saveyourchess", cwd: "/repo" }) } },
        ],
      },
      { role: "tool", tool_call_id: "1", content: "[]" },
      { role: "tool", tool_call_id: "2", content: "{}" },
      { role: "tool", tool_call_id: "3", content: "[]" },
      { role: "tool", tool_call_id: "4", content: '{"exitCode":0,"stdout":""}' },
    ],
  });
  is("where the route lists tools longer, a past call has the listed name", listed.transcript.includes("(you used mcp__chloe__memoryListFiles)"), true);
  is(
    "a past call names its file and leaves out what is long, so an edit is not copied as text",
    [listed.transcript.includes("(you used mcp__chloe__memoryEditFile on notes.html, old (...), new (...))"), listed.transcript.includes("aaaa")],
    [true, false],
  );
  is(
    "and says its short arguments, so a search is not asked again for not knowing what it was",
    listed.transcript.includes('(you used mcp__chloe__memorySearchFiles, words "Carlos & Jenny", limit 5)'),
    true,
  );
  is(
    "and keeps a single-line preview of a long or multiline shell command so the model remembers what it ran",
    listed.transcript.includes('(you used mcp__chloe__shellRun, command "grep -rn \'GA4_PROPERTY\' docs ops ls /var/log/caddy | grep saveyourchess", cwd "/repo")'),
    true,
  );
  const { copiedTranscript } = await import("./cli.ts");
  is(
    "an answer that writes the transcript on is caught, and one that talks about it is not",
    [
      copiedTranscript("(you used mcp__chloe__memoryEditFile on notes.html)\n\n[result of mcp__chloe__memoryEditFile]\n(done)\n\n[you]\nLogged."),
      copiedTranscript("[you]\nLogged."),
      copiedTranscript("Logged. I used the edit tool on notes.html.\n\n[1] a footnote"),
    ],
    [true, true, false],
  );
  is("and the instructions say a short name is the listed one", listed.system.includes("it is the one listed as `mcp__chloe__memoryListFiles`"), true);
  // The claude route sends a part a block, and the cache matches a block only if it is the same one.
  const before = asText({ messages: [{ role: "user", content: "look" }, { role: "assistant", content: "seen" }] });
  const after = asText({ messages: [{ role: "user", content: "look" }, { role: "assistant", content: "seen" }, { role: "user", content: "again" }] });
  is("the parts joined are the transcript", after.parts.join(""), after.transcript);
  is("a message added leaves every part before it as it was", after.parts.slice(0, 2), before.parts);
  is("a route that lists them as they are says nothing extra", asText({ native: "", tools: memoryListFiles, messages: [{ role: "system", content: "x" }] }).system, "x");
  is(
    "results of several calls say which call each answers",
    [both.includes("[result of memoryListFiles]\n[a]"), both.includes("[result of memorySearchFiles]\n[b]")],
    [true, true],
  );
  is(
    "and copying it word for word is a request",
    readReply(shown ?? "", memoryListFiles).call?.function.arguments,
    '{"path":"02_areas"}',
  );
  is(
    "a call written as a sentence is still a request",
    readReply('memoryListFiles with {"path":"01_projects"}', memoryListFiles).call?.function.arguments,
    '{"path":"01_projects"}',
  );
  is(
    "bracketed too, with what came before kept",
    readReply('Let me look.\n[asked for memoryListFiles with {"path":"01_projects"}]', memoryListFiles).said,
    "Let me look.",
  );
  is(
    "but only for a tool the agent has",
    readReply('send_money with {"to":"x"}', memoryListFiles).call,
    undefined,
  );
  is(
    "and not in the middle of a sentence",
    readReply('I called memoryListFiles with {"path":"01_projects"} and it was empty.', memoryListFiles).call,
    undefined,
  );

  // A morning run ended after one turn: the model asked for a file, then wrote
  // the file's contents itself and carried on. None of it ran.
  const memoryReadFile = [{ name: "memoryReadFile", description: "", parameters: { type: "object", properties: { path: { type: "string" } } } }];
  const ahead = readReply(
    [
      "I'll start with the briefing.",
      "",
      '{"tool": "memoryReadFile", "arguments": {"path": "BRIEFING.md"}}',
      "",
      "[tool_result]",
      "# BRIEFING.md",
      "Generated: 2026-10-03T06:45:02Z",
      "",
      "Sending the summary.",
      '{"tool": "memoryReadFile", "arguments": {"path": "STATUS.md"}}',
    ].join("\n"),
    memoryReadFile,
  );
  is(
    "a request followed by a result it wrote itself is the first request alone",
    ahead.calls.map((c) => c.function.arguments),
    ['{"path":"BRIEFING.md"}'],
  );
  is("with the words before it kept", ahead.said, "I'll start with the briefing.");
  is("and the rest kept aside, not acted on", ahead.dropped?.split("\n")[0], "[tool_result]");
  is(
    "a [system] heading is the model writing a result too",
    readReply('Checking mail.\n{"tool": "memoryReadFile", "arguments": {}}\n[system] {"count":0}', memoryReadFile).dropped,
    '[system] {"count":0}',
  );
  is(
    "but only for a tool the agent has",
    readReply('{"tool": "send_money", "arguments": {}}\n[tool_result]\nsent', memoryReadFile).call,
    undefined,
  );
  is(
    "and a heading with words between it and the request is an answer",
    readReply('{"tool": "memoryReadFile", "arguments": {}}\nthat is how you ask.\n[note]\nfine', memoryReadFile).call,
    undefined,
  );

  // A Telegram reply said it was filing a comment and sent the request itself
  // as the answer: the object was one closing brace short, so nothing ran.
  const short = readReply('Adding it now.\n\n{"tool":"memoryReadFile","arguments":{"path":"a {b}.html"}', memoryReadFile);
  is("a request short of its closing braces runs", short.call?.function.arguments, '{"path":"a {b}.html"}');
  is("with the words before it kept", short.said, "Adding it now.");
  is(
    "one broken some other way still goes to the tool, which says it is not JSON",
    readReply('{"tool": "memoryReadFile", "arguments": {"path": "a",,}}', memoryReadFile).call?.function.arguments,
    '{"tool": "memoryReadFile", "arguments": {"path": "a",,}}',
  );
  is("but only for a tool the agent has", readReply('{"tool": "send_money", "arguments": {', memoryReadFile).call, undefined);
}

{
  about("which route a model goes by");
  const { models, routeFor, runnable } = await import("#chloe/model/model");
  const { codexModel, readCodex } = await import("./codex.ts");
  const { cliModel } = await import("./claude.ts");
  const { forgetOpencodeModels, viaOpencode } = await import("./opencode.ts");
  const { settings } = await import("@chloejs/core");
  const before = structuredClone(settings.model);

  // Every CLI is a stand-in, so what is on the path decides nothing here. The
  // opencode one is opencodeStandIn.ts beside this file, which answers `models`
  // with two lines, which is how it says what it can carry, and `serve` as
  // opencode 2 does. It is never the real program: that would ask somebody's
  // account.
  const bin = await mkdtemp(join(tmpdir(), "chloe-bin-"));
  const fake = async (name: string, body: string) => {
    const path = join(bin, name);
    await writeFile(path, `#!/bin/sh\n${body}\n`, { mode: 0o755 });
    return path;
  };
  const anyCli = await fake("any", "exit 0");
  const standInLog = join(bin, "opencode.log");
  const opencodeCli = await fake("opencode", `exec "${process.execPath}" "${join(import.meta.dirname, "opencodeStandIn.ts")}" "${standInLog}" "$@"`);

  const pin = (claude: string, codex: string, opencode: string, antigravity: string = anyCli) => {
    Object.assign(settings.model.program, { claude, codex, antigravity, opencode });
    forgetOpencodeModels();
  };

  try {
    Object.assign(settings.model, { preferredRoute: ["claude", "codex", "opencode", "gateway"], key: "", keys: { anthropic: "", openai: "" }, models: [] });
    pin(anyCli, anyCli, opencodeCli);
    is("the first route that carries the provider wins, so anthropic is the subscription", routeFor("anthropic/claude-sonnet-5"), "claude");
    is("and openai is the plan, because claude cannot carry it", routeFor("openai/gpt-6-luna"), "codex");
    is("a name with no provider is anthropic's", routeFor("claude-sonnet-5"), "claude");
    // opencode says it carries deepseek, and it is ahead of the gateway.
    is("a provider only opencode is signed in to goes there", routeFor("deepseek/deepseek-v4-pro"), "opencode");
    // Nothing before the gateway carries it, so it is the gateway that says a key
    // is missing rather than a CLI refusing the provider for a second reason.
    is("a provider nothing else carries goes to the gateway", routeFor("openrouter/free"), "gateway");

    pin("/nowhere/claude", anyCli, opencodeCli);
    settings.model.key = "k";
    is("a route this box is not set up for is skipped", routeFor("anthropic/claude-sonnet-5"), "gateway");

    pin(anyCli, anyCli, opencodeCli);
    is("and with it set up again the key is not reached for", routeFor("anthropic/claude-sonnet-5"), "claude");

    // Claude or Codex on an API key rather than a subscription: put the gateway first.
    settings.model.preferredRoute = ["gateway", "claude", "codex", "opencode"];
    is("the gateway first sends anthropic over the key", routeFor("anthropic/claude-sonnet-5"), "gateway");
    is("and openai too", routeFor("openai/gpt-6-luna"), "gateway");
    settings.model.preferredRoute = ["claude", "codex", "opencode", "gateway"];
    process.env.CHLOE_MODEL_PREFERRED_ROUTE = "gateway";
    is("the environment is not read", routeFor("anthropic/claude-sonnet-5"), "claude");
    delete process.env.CHLOE_MODEL_PREFERRED_ROUTE;

    // A provider's own key, which only carries that provider.
    settings.model.key = "";
    settings.model.preferredRoute = ["claude", "codex", "opencode", "direct", "gateway"];
    settings.model.keys.anthropic = "a";
    is("an anthropic key is not reached for while the subscription is ahead of it", routeFor("anthropic/claude-sonnet-5"), "claude");
    settings.model.preferredRoute = ["direct", "claude", "codex", "opencode", "gateway"];
    is("put first, anthropic goes to its own API", routeFor("anthropic/claude-sonnet-5"), "direct");
    is("and openai, with no key of its own, does not", routeFor("openai/gpt-6-luna"), "codex");
    settings.model.models = ["anthropic/claude-sonnet-5", "openai/gpt-6-luna"];
    is(
      "each is offered by the route it would go by, then by each other route that runs it",
      models().map((one) => [one.model, one.route]),
      [["anthropic/claude-sonnet-5", "direct"], ["anthropic/claude-sonnet-5 via claude", "claude"], ["openai/gpt-6-luna", "codex"]],
    );
    is("a route named at the end is the one taken", routeFor("anthropic/claude-sonnet-5 via claude"), "claude");
    is("even when it is not set up, so it says what is missing", routeFor("openai/gpt-6-luna via gateway"), "gateway");
    is("a route it names is not offered again", models().filter((one) => one.model.includes("via claude via")), []);
    settings.model.models = ["openai/gpt-5.5"];
    is("opencode is offered for a model on its own list", models().map((one) => one.model), ["openai/gpt-5.5", "openai/gpt-5.5 via opencode"]);

    // Each command says what it runs: claude when it starts, codex from its catalogue.
    const listing = await fake(
      "claude-listing",
      `cat >/dev/null; echo '{"type":"control_response","response":{"response":{"models":[{"value":"opus","resolvedModel":"claude-opus-5-5"},{"value":"claude-opus-5-5","resolvedModel":"claude-opus-5-5"},{"value":"haiku","resolvedModel":"claude-haiku-5-5"}]}}}'`,
    );
    const catalogue = await fake("codex-listing", `echo '{"models":[{"slug":"gpt-6-luna","visibility":"list"},{"slug":"memory-dream","visibility":"hide"}]}'`);
    const { learnModels } = await import("#chloe/model/model");
    const { gatewayUrl } = settings.model;
    Object.assign(settings.model, { models: [], keys: { anthropic: "", openai: "" }, gatewayUrl: "http://127.0.0.1:9/chat/completions" });
    pin(listing, catalogue, opencodeCli);
    await learnModels();
    is(
      "with no shortlist, each route offers what its command says it runs, the hidden left out",
      models().map((one) => [one.model, one.route]),
      [
        ["anthropic/claude-haiku-5-5", "claude"],
        ["anthropic/claude-opus-5-5", "claude"],
        ["deepseek/deepseek-v4-pro", "opencode"],
        ["openai/gpt-5.5", "codex"],
        ["openai/gpt-5.5 via opencode", "opencode"],
        ["openai/gpt-6-luna", "codex"],
      ],
    );
    const { quickFor } = await import("#chloe/model/model");
    is(
      "each route's quick model is its own: the claude command's haiku, codex's while it lists it, on the route named",
      [quickFor("anthropic/claude-opus-5-5"), quickFor("openai/gpt-5.5"), quickFor("anthropic/claude-opus-5-5 via claude"), quickFor("deepseek/deepseek-v4-pro")],
      ["anthropic/claude-haiku-5-5", "openai/gpt-6-luna", "anthropic/claude-haiku-5-5 via claude", undefined],
    );
    Object.assign(settings.model, { models: ["anthropic/claude-opus-5.5"], key: "k", preferredRoute: ["gateway", "claude"] });
    is("another route is offered in its own spelling", models().map((one) => one.model), ["anthropic/claude-opus-5.5", "anthropic/claude-opus-5-5 via claude"]);
    Object.assign(settings.model, { models: ["anthropic/claude-sonnet-5"], key: "", gatewayUrl, preferredRoute: ["direct", "claude", "codex", "opencode", "gateway"], keys: { anthropic: "a", openai: "" } });
    pin(anyCli, anyCli, opencodeCli);
    await learnModels();
    settings.model.models = [];
    pin("/nowhere/claude", "/nowhere/codex", "/nowhere/opencode");
    settings.model.preferredRoute = ["claude", "codex", "opencode", "direct", "gateway"];
    is("with no subscription here, the key is next", routeFor("anthropic/claude-sonnet-5"), "direct");
    is("and the startup line reports it", settings.model.preferredRoute.filter(runnable), ["direct"]);
    pin(anyCli, anyCli, opencodeCli);
    const { viaKey } = await import("#chloe/model/key");
    const refusal = async (model: string) => {
      try {
        await viaKey({ model, messages: [{ role: "user", content: "hi" }] }, "direct");
        return "";
      } catch (error) {
        return (error as Error).message;
      }
    };
    is("a provider with no key says where one goes", await refusal("openai/gpt-6-luna"),
      "No openai key. Put it in .env as CHLOE_MODEL_KEYS_OPENAI, and in chloe.config.ts's settings as `model: { keys: { openai: process.env.CHLOE_MODEL_KEYS_OPENAI } }`.");
    is("and one it has no place for says how else to reach it", (await refusal("deepseek/deepseek-chat")).startsWith("deepseek has no place in model.keys"), true);
    settings.model.keys.anthropic = "";
    settings.model.key = "k";
    settings.model.preferredRoute = ["claude", "codex", "opencode", "gateway"];

    // The claude command would bill one of these over the subscription.
    const keyless = await fake("claude-keyless", 'cat >/dev/null; printf \'{"type":"result","result":"[%s%s]","is_error":false}\' "$ANTHROPIC_API_KEY" "$ANTHROPIC_AUTH_TOKEN"');
    pin(keyless, anyCli, opencodeCli);
    process.env.ANTHROPIC_API_KEY = "sk-ant-in-env";
    process.env.ANTHROPIC_AUTH_TOKEN = "token-in-env";
    const { viaClaude: viaClaudeKeyless } = await import("./claude.ts");
    const keylessSaid = await viaClaudeKeyless({ model: "anthropic/claude-sonnet-5", messages: [{ role: "user", content: "hi" }] } as any);
    delete process.env.ANTHROPIC_API_KEY;
    delete process.env.ANTHROPIC_AUTH_TOKEN;
    is("the claude route is never handed an Anthropic key, so it stays on the subscription", keylessSaid.text, "[]");
    pin(anyCli, anyCli, opencodeCli);

    // An effort is the CLI's own flag, and the answer says it was asked.
    const thinking = await fake("claude-effort", `cat >/dev/null; for one in "$@"; do last="$was $one"; was="$one"; case "$last" in "--effort "*) said="$one";; esac; done; printf '{"type":"result","result":"[%s]","is_error":false}' "$said"`);
    pin(thinking, anyCli, opencodeCli);
    const effortSaid = await viaClaudeKeyless({ model: "anthropic/claude-sonnet-5", effort: "low", messages: [{ role: "user", content: "hi" }] });
    const noEffort = await viaClaudeKeyless({ model: "anthropic/claude-sonnet-5", messages: [{ role: "user", content: "hi" }] });
    is("an effort reaches the claude command as --effort, and none is said when none was asked", [effortSaid.text, effortSaid.effort, noEffort.text, noEffort.effort], ["[low]", "low", "[]", undefined]);
    pin(anyCli, anyCli, opencodeCli);

    // A model now and then loops on its own tool syntax until the most an
    // answer may be, which by default takes ten minutes.
    const capped = await fake("claude-capped", 'cat >/dev/null; printf \'{"type":"result","result":"%s","is_error":false}\' "$CLAUDE_CODE_MAX_OUTPUT_TOKENS"');
    pin(capped, anyCli, opencodeCli);
    const { viaClaude } = await import("./claude.ts");
    const said = await viaClaude({ model: "anthropic/claude-sonnet-5", messages: [{ role: "user", content: "hi" }] } as any);
    is("the claude route caps each answer", said.text, "16000");

    // A program that never answers, stuck on a login or the network, is
    // stopped at the time limit, and killed when it will not stop.
    const stuck = await fake("claude-stuck", "trap '' TERM; sleep 30");
    pin(stuck, anyCli, opencodeCli);
    const { ask } = await import("#chloe/model/model");
    const wasLimit = settings.model.timeLimit;
    settings.model.timeLimit = 0.01;
    const began = Date.now();
    const stopped = await ask({ model: "anthropic/claude-sonnet-5", messages: [{ role: "user", content: "hi" }] }).then(
      () => "answered",
      (error: Error) => error.message,
    );
    settings.model.timeLimit = wasLimit;
    is("a call past the time limit fails, saying so", stopped.startsWith("Model call stopped: anthropic/claude-sonnet-5 on the claude route gave no answer within 0.01 minutes"), true);
    is("and does not wait for the program", Date.now() - began < 10_000, true);
    pin(capped, anyCli, opencodeCli);

    // With tools, they are real tool calls through the server beside the
    // route, and the calls are read from the CLI's record, never from words.
    // The stand-in answers in that record only when it was handed the server
    // and told to stop after one answer.
    const record = [
      '{"type":"assistant","message":{"content":[{"type":"text","text":"=\\"gmailReadEmail\\""},{"type":"tool_use","name":"mcp__chloe__gmailReadEmail","input":{"days":7}},{"type":"tool_use","name":"Bash","input":{}}]}}',
      '{"type":"result","subtype":"error_max_turns","is_error":true,"result":"","total_cost_usd":0.001}',
    ].join("\n");
    await writeFile(join(bin, "record.jsonl"), `${record}\n`);
    const toolCli = await fake(
      "claude-tools",
      `cat >/dev/null; case "$*" in *--mcp-config*--max-turns\\ 1*) cat "${join(bin, "record.jsonl")}" ;; *) printf '{"type":"result","result":"no tools","is_error":false}' ;; esac`,
    );
    pin(toolCli, anyCli, opencodeCli);
    const tools = [{ name: "gmailReadEmail", description: "Read mail.", parameters: { type: "object", properties: { days: { type: "number" } } } }];
    const asked = await viaClaude({ model: "anthropic/claude-sonnet-5", messages: [{ role: "user", content: "mail?" }], tools } as any);
    is("with tools, a call is read from the record", asked.toolCalls.map((c) => [c.function.name, c.function.arguments]), [["gmailReadEmail", '{"days":7}']]);
    is("only a call to a tool it was handed", asked.toolCalls.length, 1);
    is("and words are only words, whatever they look like", asked.text, '="gmailReadEmail"');
    is("stopping after one answer to ask is not a failure", asked.cost, 0.001);

    // Called by its own name, the CLI refuses it, the model tries again, and
    // the CLI exits 1 past its one answer.
    const bare = [
      '{"type":"assistant","message":{"content":[{"type":"tool_use","name":"gmailReadEmail","input":{"days":7}}]}}',
      '{"type":"user","message":{"content":[{"type":"tool_result","content":"<tool_use_error>Error: No such tool available: gmailReadEmail</tool_use_error>"}]}}',
      '{"type":"assistant","message":{"content":[{"type":"tool_use","name":"gmailReadEmail","input":{"days":7}},{"type":"tool_use","name":"Bash","input":{}}]}}',
      '{"type":"result","subtype":"error_max_turns","is_error":true,"total_cost_usd":0.002}',
    ].join("\n");
    await writeFile(join(bin, "bare.jsonl"), `${bare}\n`);
    pin(await fake("claude-bare", `cat >/dev/null; cat "${join(bin, "bare.jsonl")}"; exit 1`), anyCli, opencodeCli);
    const byName = await viaClaude({ model: "anthropic/claude-sonnet-5", messages: [{ role: "user", content: "mail?" }], tools } as any);
    is("a call by the tool's own name counts, once", byName.toolCalls.map((c) => [c.function.name, c.function.arguments]), [["gmailReadEmail", '{"days":7}']]);
    const lost = [
      '{"type":"assistant","message":{"content":[{"type":"tool_use","name":"Bash","input":{}}]}}',
      '{"type":"result","subtype":"error_max_turns","is_error":true,"total_cost_usd":0.002}',
    ].join("\n");
    await writeFile(join(bin, "lost.jsonl"), `${lost}\n`);
    pin(await fake("claude-lost", `cat >/dev/null; cat "${join(bin, "lost.jsonl")}"; exit 1`), anyCli, opencodeCli);
    const why = await viaClaude({ model: "anthropic/claude-sonnet-5", messages: [{ role: "user", content: "mail?" }], tools } as any).then(
      () => "",
      (error: Error) => error.message,
    );
    is("a failure says the CLI's reason, not its opening line", why, "Model call refused: claude exited 1: error_max_turns");
    pin(anyCli, anyCli, opencodeCli);

    const { spawn } = await import("node:child_process");
    const specs = join(bin, "tools.json");
    await writeFile(specs, JSON.stringify(tools));
    const server = spawn(process.execPath, [join(import.meta.dirname, "toolServer.ts"), specs]);
    const heard: string[] = [];
    server.stdout.on("data", (chunk: Buffer) => heard.push(...chunk.toString().split("\n").filter(Boolean)));
    server.stdin.write('{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-06-18"}}\n');
    server.stdin.write('{"jsonrpc":"2.0","method":"notifications/initialized"}\n');
    server.stdin.write('{"jsonrpc":"2.0","id":2,"method":"tools/list"}\n');
    server.stdin.write('{"jsonrpc":"2.0","id":3,"method":"tools/call","params":{"name":"gmailReadEmail","arguments":{}}}\n');
    for (let i = 0; i < 100 && heard.length < 3; i++) await new Promise((done) => setTimeout(done, 20));
    server.kill();
    const answers = heard.map((one) => JSON.parse(one));
    is("the tool server answers who it is", answers[0]?.result?.serverInfo?.name, "chloe");
    is("lists the tools it was handed, with their arguments", answers[1]?.result?.tools, [{ name: "gmailReadEmail", description: "Read mail.", inputSchema: tools[0].parameters }]);
    is("and runs nothing when one is called", answers[2]?.result?.content?.[0]?.text.startsWith("Asked for."), true);

    pin("/nowhere/claude", "/nowhere/codex", "/nowhere/opencode");
    is("a route with no program is not set up, and a key is still the gateway", settings.model.preferredRoute.filter(runnable), ["gateway"]);
    pin(anyCli, anyCli, opencodeCli);
    is("and the order is what the startup line reports", settings.model.preferredRoute.filter(runnable), ["claude", "codex", "opencode", "gateway"]);

    is("the codex cli is handed the name alone", codexModel("openai/gpt-6-luna"), "gpt-6-luna");
    let refused = "";
    try {
      codexModel("anthropic/claude-sonnet-5");
    } catch (error) {
      refused = (error as Error).message;
    }
    is("and refuses another provider's model before running anything", refused.includes("can only run OpenAI models"), true);
    is("the claude cli writes a dash for a dot", cliModel("anthropic/claude-haiku-4.5"), "claude-haiku-4-5");

    const lines = [
      '{"type":"thread.started","thread_id":"t"}',
      '{"type":"turn.started"}',
      '{"type":"item.completed","item":{"id":"item_0","type":"agent_message","text":"Five."}}',
      '{"type":"turn.completed","usage":{"input_tokens":7572,"cached_input_tokens":1792,"output_tokens":25}}',
    ].join("\n");
    is("codex's lines are read for the message and the tokens", readCodex(lines), { text: "Five.", calls: [], tokensIn: 7572, tokensOut: 25 });

    const { viaCodex } = await import("./codex.ts");
    const asks = [
      '{"type":"item.completed","item":{"type":"agent_message","text":"Let me look."}}',
      '{"type":"item.started","item":{"id":"item_1","type":"mcp_tool_call","server":"chloe","tool":"webSearch","arguments":{"query":"one"}}}',
      '{"type":"item.completed","item":{"id":"item_1","type":"mcp_tool_call","server":"chloe","tool":"webSearch","arguments":{"query":"one"}}}',
      '{"type":"item.started","item":{"id":"item_2","type":"mcp_tool_call","server":"chloe","tool":"webSearch","arguments":{"query":"two"}}}',
      '{"type":"item.completed","item":{"type":"agent_message","text":"It says it will come next, so I cannot answer."}}',
    ];
    const readAsks = readCodex(asks.join("\n"));
    is(
      "what it asked for is read as calls, with its words from before and none from after",
      [readAsks.text, readAsks.calls.map((one) => [one.function.name, one.function.arguments])],
      ["Let me look.", [["webSearch", '{"query":"one"}'], ["webSearch", '{"query":"two"}']]],
    );
    const printed = `/tmp/chloe-codex-args-${process.pid}`;
    // Waits on: a route that did not stop it would take the whole minute.
    const asking = await fake("codex-asking", `echo "$@" > ${printed}; cat > /dev/null; cat <<'LINES'\n${asks.slice(0, 4).join("\n")}\nLINES\nexec sleep 60`);
    const heldProgram = settings.model.program.codex;
    settings.model.program.codex = asking;
    const started = Date.now();
    const answered = await viaCodex({
      model: "openai/gpt-6-luna",
      messages: [{ role: "user", content: "search twice" }],
      tools: [{ name: "webSearch", description: "Search.", parameters: { type: "object" } }],
      effort: "medium",
    });
    settings.model.program.codex = heldProgram;
    is("handed real tools, it asks with them and is stopped once it has", [answered.toolCalls?.length, answered.text, Date.now() - started < 20_000], [2, "Let me look.", true]);
    const handed = await readFile(printed, "utf8");
    await rm(printed, { force: true });
    is(
      "with the tool server required and its own search, pictures and shell off",
      ["mcp_servers.chloe.required=true", 'approval_policy="never"', 'web_search="disabled"', "image_generation", "shell_tool"].map((one) => handed.includes(one)),
      [true, true, true, true, true],
    );
    is("and an effort as its reasoning setting", [handed.includes('model_reasoning_effort="medium"'), answered.effort], [true, "medium"]);
    // Built-in codex MCP calls (server: "codex", e.g. list_mcp_resources) must NOT trigger early stop.
    const builtinThenReply = await fake(
      "codex-builtin",
      `cat > /dev/null; printf '%s\\n' '{"type":"item.started","item":{"id":"item_0","type":"mcp_tool_call","server":"codex","tool":"list_mcp_resources","arguments":{}}}'; sleep 1.5; printf '%s\\n' '{"type":"item.completed","item":{"id":"item_1","type":"agent_message","text":"Done."}}' '{"type":"turn.completed","usage":{"input_tokens":10,"output_tokens":2}}'`,
    );
    settings.model.program.codex = builtinThenReply;
    const afterBuiltin = await viaCodex({
      model: "openai/gpt-6-luna",
      messages: [{ role: "user", content: "hi" }],
      tools: [{ name: "webSearch", description: "Search.", parameters: { type: "object" } }],
    });
    settings.model.program.codex = heldProgram;
    is("ignores built-in codex MCP calls and waits for the real reply", [afterBuiltin.text, afterBuiltin.toolCalls?.length], ["Done.", 0]);
    let failed = "";
    try {
      readCodex('{"type":"turn.started"}\n{"type":"turn.failed","error":{"message":"The model is not supported"}}');
    } catch (error) {
      failed = (error as Error).message;
    }
    is("and a failed turn is the error, in its words", failed, "Model call refused: codex: The model is not supported");

    // The antigravity route: a subscription at Google. Its tools are described
    // in the prompt, because the CLI refuses every tool of its own in headless
    // mode and cannot prompt for one.
    const heldModel = structuredClone(settings.model);
    const { antigravityModel, readAntigravity, viaAntigravity } = await import("./antigravity.ts");
    is("the antigravity cli is handed the name alone", antigravityModel("google/gemini-3.8-flash-high"), "gemini-3.8-flash-high");
    let antigravityRefused = "";
    try {
      antigravityModel("anthropic/claude-sonnet-5");
    } catch (error) {
      antigravityRefused = (error as Error).message;
    }
    is("and refuses another provider's model before running anything", antigravityRefused.includes("can only run Google models"), true);

    const antigravityStream = [
      '{"event":"init","conversation_id":"c","init":{"cwd":"/tmp","tools":[],"permission_mode":"request-review"}}',
      '{"event":"step_update","step_update":{"conversation_id":"c","step_index":0,"state":"DONE","step_type":"user_input"}}',
      '{"event":"step_update","step_update":{"conversation_id":"c","step_index":1,"state":"ACTIVE","step_type":"agent_response","text_delta":"Look"}}',
      '{"event":"step_update","step_update":{"conversation_id":"c","step_index":1,"state":"DONE","step_type":"agent_response","text_delta":"","usage":{"input_tokens":120,"output_tokens":8}}}',
      '{"event":"result","result":{"conversation_id":"c","status":"SUCCESS","response":"Look\\n{ \\"tool\\": \\"gmailReadEmail\\", \\"arguments\\": { \\"days\\": 7 } }","num_turns":1,"usage":{"input_tokens":120,"output_tokens":8}}}',
    ].join("\n");
    const read = readAntigravity(antigravityStream);
    is("antigravity's stream is read for the words and the tokens", [read.said.startsWith("Look"), read.tokensIn, read.tokensOut], [true, 120, 8]);
    is("and a failed run is its reason, not the words",
      readAntigravity('{"event":"result","result":{"status":"ERROR","error":"authentication failed or timed out"}}').problem,
      "authentication failed or timed out");

    const antigravityTools = [{ name: "gmailReadEmail", description: "Read mail.", parameters: { type: "object", properties: { days: { type: "number" } } } }];
    await writeFile(join(bin, "antigravity.jsonl"), `${antigravityStream}\n`);
    const agyArgs = join(bin, "agy-args.txt");
    const agyAgent = join(bin, "agy-agent.md");
    pin(anyCli, anyCli, opencodeCli, await fake("agy-stream", `printf '%s' "$*" > "${agyArgs}"; cat ".agents/agents/chloe/agent.md" > "${agyAgent}" 2>/dev/null; cat >/dev/null; cat "${join(bin, "antigravity.jsonl")}"`));
    settings.model.preferredRoute = ["claude", "codex", "antigravity", "opencode", "direct", "gateway"];
    is("google goes to the antigravity route when it is set up", routeFor("google/gemini-3.8-flash-high"), "antigravity");
    const antigravityAnswer = await viaAntigravity({ model: "google/gemini-3.8-flash-high", messages: [{ role: "user", content: "mail?" }], tools: antigravityTools } as any);
    is("and a run on it reads the tool it asked for back out of the reply, with no price",
      [antigravityAnswer.text, antigravityAnswer.toolCalls.map((c) => [c.function.name, c.function.arguments]), antigravityAnswer.cost],
      ["Look", [["gmailReadEmail", '{"days":7}']], undefined]);
    is("it runs as a custom agent with no tools of the CLI's own, which headless would refuse",
      [(await readFile(agyArgs, "utf8")).includes("--agent chloe"), (await readFile(agyAgent, "utf8")).includes("tools: []")],
      [true, true]);

    // agy prints its own note after the calls when there are several, and the
    // model copies it: words after the JSON, which would stop the call being read.
    const notedStream = JSON.stringify({
      event: "result",
      result: {
        status: "SUCCESS",
        response: '{"tool":"gmailReadEmail","arguments":{"days":7}}\n\n<CALLING_TOOLS_IN_PARALLEL>\nNote: Calling gmailReadEmail.\n</CALLING_TOOLS_IN_PARALLEL>',
        usage: { input_tokens: 10, output_tokens: 2 },
      },
    });
    await writeFile(join(bin, "antigravity-noted.jsonl"), `${notedStream}\n`);
    pin(anyCli, anyCli, opencodeCli, await fake("agy-noted", `cat >/dev/null; cat "${join(bin, "antigravity-noted.jsonl")}"`));
    const noted = await viaAntigravity({ model: "google/gemini-3.8-flash-high", messages: [{ role: "user", content: "mail?" }], tools: antigravityTools } as any);
    is("a call agy's own note trails is still read, and the note is not the answer",
      [noted.toolCalls.map((c) => [c.function.name, c.function.arguments]), noted.text],
      [[["gmailReadEmail", '{"days":7}']], ""]);

    await writeFile(join(bin, "agy-models.txt"), "Fetching available models...\ngemini-3.8-flash-high\tGemini 3.8 Flash (High)\ngemini-3.1-pro-low\tGemini 3.1 Pro (Low)\n");
    pin(anyCli, anyCli, opencodeCli, await fake("agy-listing", `cat "${join(bin, "agy-models.txt")}"`));
    const { antigravityModels } = await import("./antigravity.ts");
    is("each model the antigravity command lists is offered under google",
      await antigravityModels(), ["google/gemini-3.8-flash-high", "google/gemini-3.1-pro-low"]);

    // The CLI would bill a Gemini key ahead of the plan, the way the claude
    // command does.
    pin(anyCli, anyCli, opencodeCli, await fake("agy-keyless", 'cat >/dev/null; printf \'{"event":"result","result":{"status":"SUCCESS","response":"[%s]","usage":{}}}\\n\' "$GEMINI_API_KEY"'));
    process.env.GEMINI_API_KEY = "gk-in-env";
    const keylessAntigravity = await viaAntigravity({ model: "google/gemini-3.8-flash-high", messages: [{ role: "user", content: "hi" }] } as any);
    delete process.env.GEMINI_API_KEY;
    is("the antigravity route is never handed a Google key, so it stays on the plan", keylessAntigravity.text, "[]");
    Object.assign(settings.model, heldModel);
    pin(anyCli, anyCli, opencodeCli);

    // The opencode route starts a server of opencode's own for each call and
    // talks to it. The stand-in answers as opencode 2 does, with what the
    // model's name asks for, and writes down everything it was sent.
    const logged = async () => (await readFile(standInLog, "utf8")).split("\n").filter(Boolean).map((line): Record<string, any> => JSON.parse(line));
    const { UsageLimit } = await import("#chloe/model/model");
    const mail = [{ name: "gmailReadEmail", description: "Read mail.", parameters: { type: "object", properties: { days: { type: "number" } } } }];
    pin(anyCli, anyCli, opencodeCli);
    await writeFile(standInLog, "");
    const opened = await viaOpencode({ model: "opencode-go/calls", messages: [{ role: "system", content: "Be brief." }, { role: "user", content: "mail?" }], tools: mail } as any);
    const sent = await logged();
    is("on the opencode route a call is read from opencode's events", opened.toolCalls.map((c) => [c.function.name, c.function.arguments]), [["gmailReadEmail", '{"days":7}']]);
    is("as a tool it was handed, once, and a tool of opencode's own does not count", opened.toolCalls.length, 1);
    is("the words are its own session's", opened.text, "Looking.");
    is("and so are the cost and the tokens", [opened.cost, opened.tokensIn, opened.tokensOut], [0.002, 50, 7]);
    const written = sent.find((one) => one.what === "config");
    is("every tool of opencode's own is refused, and each of chloe's asked about", written?.config?.agents?.chloe?.permissions, [
      { action: "*", resource: "*", effect: "deny" },
      { action: "chloe_*", resource: "*", effect: "ask" },
    ]);
    is("its instructions are the request's, and no session title is asked for", [written?.config?.agents?.chloe?.system.startsWith("Be brief."), written?.config?.agents?.title], [true, { disabled: true }]);
    is("it runs in a folder of its own, PWD and all", written?.pwd.includes("chloe-opencode-"), true);
    is("the tool server it is given lists the tools, each offered as itself", [sent.find((one) => one.what === "listed")?.tools, written?.config?.mcp?.servers?.chloe?.codemode], [["gmailReadEmail"], false]);
    const prompt = sent.find((one) => one.path?.endsWith("/prompt"));
    is("the prompt waits until opencode has the tools", prompt?.listed, true);
    is("and is the conversation", prompt?.body?.text.includes("mail?"), true);
    is("each ask is refused with no message, which ends the answer", sent.filter((one) => one.path?.includes("/permission/")).map((one) => one.body), [{ decision: "reject" }, { decision: "reject" }]);
    is("on the password made for the call", sent.some((one) => one.what === "refused"), false);
    is("and then the session and the server are gone", [sent.some((one) => one.method === "DELETE"), sent.at(-1)?.what], [true, "stopped"]);

    // The conversation goes to opencode as real past turns, so a model reads a
    // past call as a call and has no words of it to copy. The newest turn is
    // the only thing sent as a prompt.
    await writeFile(standInLog, "");
    await viaOpencode({
      model: "opencode-go/calls",
      tools: mail,
      messages: [
        { role: "system", content: "Be brief." },
        { role: "user", content: "read my mail" },
        { role: "assistant", content: "Looking.", tool_calls: [{ id: "call_1", type: "function", function: { name: "gmailReadEmail", arguments: '{"days":7}' } }] },
        { role: "tool", tool_call_id: "call_1", content: "[]" },
        { role: "user", content: "and again" },
      ],
    } as any);
    const turns = await logged();
    const imported = turns.find((one) => one.path === "/api/experimental/session/import")?.body;
    is(
      "a past call is imported as a real call with its own result, never as words",
      [imported.messages.length, imported.messages[1].type, imported.messages[1].content],
      [
        2,
        "assistant",
        [
          { type: "text", text: "Looking." },
          {
            type: "tool",
            id: imported.messages[1].content[1].id,
            name: "chloe_gmailReadEmail",
            state: { status: "completed", input: { days: 7 }, content: [{ type: "text", text: "[]" }] },
            time: imported.messages[1].content[1].time,
          },
        ],
      ],
    );
    is("and the newest turn alone is the prompt", turns.find((one) => one.path?.endsWith("/prompt"))?.body.text, "and again");
    is("the import names the model asked for", imported.info.model, { providerID: "opencode-go", id: "calls" });
    const kept = turns.find((one) => one.what === "imported");
    is(
      "and opencode keeps the assistant's turn, not only the user's, so a model sees what it did",
      [kept?.sent, kept?.kept, kept?.types],
      [2, 2, ["user", "assistant"]],
    );

    await writeFile(standInLog, "");
    await viaOpencode({
      model: "opencode-go/calls",
      tools: mail,
      messages: [
        { role: "user", content: "read my mail" },
        { role: "assistant", content: "Looking.", tool_calls: [{ id: "call_1", type: "function", function: { name: "gmailReadEmail", arguments: '{"days":7}' } }] },
        { role: "tool", tool_call_id: "call_1", content: "[]" },
      ],
    } as any);
    const carried = await logged();
    is(
      "a history that ends on a tool's result is imported whole, and the model is asked only to carry on",
      [carried.find((one) => one.path === "/api/experimental/session/import")?.body.messages.length, carried.find((one) => one.path?.endsWith("/prompt"))?.body.text],
      [2, ""],
    );

    // The endpoint is experimental, so an opencode without it falls back to the
    // whole conversation as one block of text.
    await writeFile(standInLog, "");
    const fell = await viaOpencode({ model: "opencode-go/refuse", messages: [{ role: "user", content: "mail?" }] } as any);
    const tried = await logged();
    is(
      "when opencode will not take the import the conversation goes as one block of text",
      [tried.some((one) => one.path === "/api/experimental/session/import"), tried.find((one) => one.path?.endsWith("/prompt"))?.body.text],
      [true, "[user]\nmail?"],
    );
    is("and the answer comes back all the same", fell.text, "Five.");

    await writeFile(standInLog, "");
    const plain = await viaOpencode({ model: "opencode-go/words", messages: [{ role: "user", content: "2+3?" }] } as any);
    is("with no tools the answer is its words, its cost and its tokens", [plain.text, plain.toolCalls, plain.cost, plain.tokensIn, plain.tokensOut], ["Five.", [], 0.004, 58, 5]);
    is("and no tool server is started", (await logged()).some((one) => one.what === "listed"), false);

    await writeFile(standInLog, "");
    const stray = await viaOpencode({ model: "opencode-go/stray", messages: [{ role: "user", content: "ls?" }], tools: mail } as any);
    is("a call that fails before it is asked about stops opencode before it asks the model again", [stray.text, stray.toolCalls], ["Hm.", []]);
    is("by stopping the session", (await logged()).some((one) => one.path?.endsWith("/interrupt")), true);

    const limited = await viaOpencode({ model: "opencode-go/limit", messages: [{ role: "user", content: "hi" }] } as any).then(
      () => undefined,
      (error: Error) => error,
    );
    is("a usage limit is said as one", [limited instanceof UsageLimit, limited?.message.endsWith("It says: You have hit your usage limit")], [true, true]);
    const unavailable = await viaOpencode({ model: "opencode-go/missing", messages: [{ role: "user", content: "hi" }] } as any).then(
      () => "",
      (error: Error) => error.message,
    );
    is("and any other failure in opencode's words", unavailable, "Model call refused: opencode: Model unavailable: opencode-go/missing");

    // Through ask() a cut-off answer is tried again rather than failing the
    // run, and a usage limit is carried on to another route. A refusal in
    // words and a call that keeps failing are not retried: the first fails
    // the same way every time, the last gives up.
    const { TryAgain } = await import("#chloe/model/model");
    const prompts = async () => (await logged()).filter((one) => one.path?.endsWith("/prompt")).length;
    await writeFile(standInLog, "");
    const hiccup = await ask({ model: "openai/gpt-5.5 via opencode", messages: [{ role: "user", content: "a hiccup, please" }] });
    is("a cut-off answer is asked again, and the run never sees the hiccup", hiccup.text, "Five.");
    is("which took two calls", await prompts(), 2);

    await writeFile(standInLog, "");
    const stillMissing = await ask({ model: "openai/missing via opencode", messages: [{ role: "user", content: "hi" }] }).then(
      () => "",
      (error: Error) => error.message,
    );
    is("a refusal in words is not tried again", [stillMissing, await prompts()], ["Model call refused: opencode: Model unavailable: opencode-go/missing", 1]);

    await writeFile(standInLog, "");
    pin("/nowhere/claude", "/nowhere/codex", opencodeCli);
    const wasKey = settings.model.key;
    settings.model.key = "";
    const stillLimited = await ask({ model: "openai/limit via opencode", messages: [{ role: "user", content: "hi" }] }).then(
      () => undefined,
      (error: Error) => error,
    );
    is("nor is a usage limit, where no other route can carry the model", [stillLimited instanceof UsageLimit, await prompts()], [true, 1]);
    settings.model.key = wasKey;

    await writeFile(standInLog, "");
    const gaveUp = await ask({ model: "openai/wobbly via opencode", messages: [{ role: "user", content: "hi" }] }).then(
      () => undefined,
      (error: Error) => error,
    );
    is("a call that keeps failing is given up on after three tries, in its own words", [gaveUp instanceof TryAgain, gaveUp?.message, await prompts()], [
      true,
      "Model call refused: opencode: timed out waiting for the provider",
      3,
    ]);

    pin(anyCli, anyCli, "/nowhere/opencode");
    const absent = await viaOpencode({ model: "opencode-go/words", messages: [{ role: "user", content: "hi" }] } as any).then(
      () => "",
      (error: Error) => error.message,
    );
    is("a program that is not there says so", absent.startsWith("The opencode route needs"), true);

    // A plan run out is not the end of the call. First the same model on
    // every other route set up here, and then, only on `best` (or an agent's
    // `best: true`), another plan's best model. What answered is said in
    // `moved`, on the run's line.
    const claudeLimited = await fake(
      "claude-out",
      `echo '{"type":"result","is_error":true,"result":"You have hit your usage limit. Your limit will reset at 5pm (UTC)."}'`,
    );
    const codexFive = await fake(
      "codex-five",
      `echo '{"type":"item.completed","item":{"type":"agent_message","text":"Five."}}'; echo '{"type":"turn.completed","usage":{"input_tokens":1,"output_tokens":1}}'`,
    );
    const catalogue2 = await fake(
      "codex-catalogue2",
      `echo '{"models":[{"slug":"gpt-6.2-pro","visibility":"list"},{"slug":"gpt-6-luna","visibility":"list"}]}'`,
    );
    // The gateway's own list is not fetched here: model.gatewayUrl points
    // somewhere dead for the listing, so the prices below stay.
    const wasUrl = settings.model.gatewayUrl;
    settings.model.key = "";
    Object.assign(settings.model, { preferredRoute: ["claude", "codex", "antigravity", "opencode", "gateway"], keys: { anthropic: "", openai: "" }, gatewayUrl: "http://127.0.0.1:9/chat/completions" });
    pin(claudeLimited, catalogue2, opencodeCli);
    (await import("#chloe/model/key")).learnPrices([
      { id: "openai/gpt-6.2-pro", pricing: { input: "1", output: "4" } },
      { id: "openai/gpt-6-luna", pricing: { input: "1", output: "2" } },
    ]);
    await learnModels();
    Object.assign(settings.model, { gatewayUrl });
    pin(claudeLimited, codexFive, opencodeCli);
    const hitsLimit = await ask({ model: "anthropic/claude-haiku-5-5", messages: [{ role: "user", content: "hi" }] }).then(
      () => undefined,
      (error: Error) => error,
    );
    is("a limit with nowhere else to go is said as one", hitsLimit instanceof UsageLimit, true);
    const bestAnswered = await ask({ model: "anthropic/claude-haiku-5-5", best: true, messages: [{ role: "user", content: "hi" }] });
    is(
      "with best, the strongest model of another plan takes the call",
      [bestAnswered.text, bestAnswered.moved],
      ["Five.", "anthropic/claude-haiku-5-5 was out everywhere here, so openai/gpt-6.2-pro answered on the codex route."],
    );
    pin(claudeLimited, "/nowhere/codex", opencodeCli);
    settings.model.key = "k";
    // The same model on another route: a gateway of the case's own, so what
    // it answers and how many calls it took are the case's to say.
    const { createServer } = await import("node:http");
    const calls: string[] = [];
    const own = createServer((request, response) => {
      let raw = "";
      request.on("data", (chunk) => (raw += chunk));
      request.on("end", () => {
        void calls.push(raw);
        response.writeHead(200, { "content-type": "application/json" });
        response.end(JSON.stringify({ choices: [{ message: { role: "assistant", content: "Through the little gateway." } }], usage: { prompt_tokens: 1, completion_tokens: 4, cost: 0.0005 } }));
      });
    });
    await new Promise<void>((up) => own.listen(0, "127.0.0.1", up));
    const ownUrl = `http://127.0.0.1:${(own.address() as { port: number }).port}/v1/chat/completions`;
    Object.assign(settings.model, { gatewayUrl: ownUrl });
    const sameModel = await ask({ model: "anthropic/claude-haiku-5-5", best: true, messages: [{ role: "user", content: "hi" }] });
    is(
      "the same model is first tried on each other route this box can reach it by",
      [sameModel.text, sameModel.moved],
      ["Through the little gateway.", "anthropic/claude-haiku-5-5 went by the gateway route: the claude route was out of its limit."],
    );
    is("and it took one call", calls.length, 1);
    own.close();
    Object.assign(settings.model, { key: "", gatewayUrl: wasUrl });

    // What is on offer is what this box can run: a route with no program is left out.
    Object.assign(settings.model, { preferredRoute: ["claude", "codex", "opencode", "gateway"], key: "", models: ["openai/gpt-6-luna", "anthropic/claude-sonnet-5", "openai/gpt-6-luna"] });
    pin("/nowhere/claude", "/nowhere/codex", "/nowhere/opencode");
    is("nothing is offered when no route is set up", models(), []);
    pin("/nowhere/claude", anyCli, "/nowhere/opencode");
    is("a model is offered once its program is there, and once only", models(), [{ model: "openai/gpt-6-luna", route: "codex", short: true }]);
    const agent = agentFor(codeJob("nightly", async () => ({})));
    agent.model = "openai/gpt-5.5";
    is("an agent's own model is offered after the list", models(agent).map((one) => one.model), ["openai/gpt-6-luna", "openai/gpt-5.5"]);

    // With no shortlist, what each route says it carries is the offer.
    pin("/nowhere/claude", "/nowhere/codex", opencodeCli);
    settings.model.models = [];
    is("with no shortlist, a route is asked what it has", models().map((one) => one.model), ["deepseek/deepseek-v4-pro", "openai/gpt-5.5"]);
    // Back to the stand-in the top of this file set, rather than to "opencode":
    // the real one on the path would be in reach of every case below.
    pin("claude", "codex", "/nowhere/opencode");
    await rm(bin, { recursive: true, force: true });
  } finally {
    Object.assign(settings.model, before);
  }
}

