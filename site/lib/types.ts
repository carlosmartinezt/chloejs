// The shapes the server answers with. Every one of these is what a route in
// serve/ in chloejs returns, so a change there is a change here.

export interface AgentSummary {
  id: string;
  /** What to call it on the page, when that is not its id. */
  name?: string;
  identity: string;
  /** How hard the model thinks, from its agent.ts. */
  effort?: string;
  /** Step limit from `stopWhen: isStepCount(n)` in agent.ts. */
  stopSteps?: number;
  /** True when `stopWhen` is written as custom code in agent.ts. */
  stopWhenCode?: boolean;
  /** What its runs go to now: what its definition names. */
  model: string;
  /** What its definition names. */
  declaredModel: string;
  /** Whether its definition puts it on Auto. */
  auto?: boolean;
  /** Whether its definition says Best available. */
  best?: boolean;
  /** The quick model Auto hands an easy message, when it has one. Without one, Auto is not offered. */
  quick?: string;
  /** Every pick made on the fly: "routine:<id>" or "chat:<thread>". */
  chosen: { scope: string; model: string; at: string }[];
  /** The model this person's new chats start on, when they picked one. */
  mine?: string;
  /** The ways in it binds: telegram, api, whatever else. */
  channels: string[];
  /** Whether a token may chat to it or run its jobs. It binds an api channel. */
  api: boolean;
  /** What the site calls its memory. Every agent has one. */
  memory: string;
  tools: string[];
  /** What the page calls each tool that has a title of its own. The others are said by their name in words. */
  titles?: Record<string, string>;
  /** Every ability, and whether it is on. */
  abilities?: { name: string; label: string; on: boolean }[];
  /** Where each tool it did not write itself comes from, like "abilities.memory". A runtime older than 0.34 sends none. */
  toolsFrom?: Record<string, string>;
  skills: string[];
  /** `channels` is set for a routine only a message on those channels starts. */
  routines: { id: string; description?: string; cron?: string; when?: string; timezone: string; model: string; code?: boolean; files: string[]; channels?: string[]; editable?: boolean; deletable?: boolean }[];
}

export interface RunRow {
  id: string;
  agent: string;
  started: string;
  finished: string | null;
  /** The channel it came in on, like "schedule", "telegram" or "terminal". */
  source: string;
  /** The job it was, or null when somebody started it by talking to the agent. */
  job?: string | null;
  model?: string;
  /** The start of what the person wrote, enough for a line. */
  asked?: string | null;
  reply?: string | null;
  steps: number;
  cost: number;
  /** How many of its model answers came with no price. Above 0, it spent at least `cost`. */
  unpriced?: number;
  error: string | null;
  summary?: string | null;
  /** When it was archived, or null. An archived run is left out of the log unless asked for. */
  archived?: string | null;
  /** 1 for a trial run, which sent nothing. */
  trial?: number;
  /** The conversation it was a turn of, or null for a job. */
  thread?: string | null;
}

/**
 * A line of a run: a model answer, a tool call, or one step of a job.
 *
 * One shape for two: a prompt run writes LoopStep and a job writes Line, and
 * they agree on very little, so almost everything here is optional and which
 * fields are set says which kind of line it is.
 */
export interface Step {
  /** Set on a prompt run's lines: which turn of the loop it was. */
  step?: number;
  /** Set on a job's lines: its place in the order. */
  seq?: number;
  /** When it happened. Prompt runs from before 21 Sept 2026 did not keep it. */
  at?: string;
  say?: string;
  /** What the model wrote after its requests as if they had run. None of it ran. */
  dropped?: string;
  /** Set on the line where a run the service stopped picked up again. */
  carried?: string;
  /** Set on the first line of a reply on Auto: which model it went to, and why. */
  chose?: string;
  /** Set on a line whose call did not stay where it was asked: what went where, and why. */
  moved?: string;
  /** A message the person sent while the reply was going, read by the model here. */
  heard?: string;
  /** Set on a prompt run's model line: the tools it asked for by name. */
  wants?: string[];
  cost?: number;
  /** On a model answer, or a job's model or agent step: how hard the model was asked to think, when it was asked. */
  effort?: string;
  /** A prompt run's model line: true when the answer came with no price. A job's line: how many of its answers did. */
  unpriced?: boolean | number;
  tool?: string;
  /** Set on a tool call that only touched the agent itself: its folder, memory, runs, skills or the guides. */
  own?: boolean;
  args?: unknown;
  result?: unknown;
  /** Set on a job's lines. */
  kind?: "step" | "model" | "ask" | "agent" | "wait";
  name?: string;
  ms?: number;
  note?: string;
  /** Set on a tool call the job would not allow. It never ran. */
  refused?: boolean;
  /** Set on a tool call that went back to the model as a failure, and on a job's line as why the step did not finish. */
  failed?: boolean | string;
  /** Set on an agent step: every tool it ran, and the ones it was not allowed to. */
  calls?: { toolName: string; input: unknown; output: unknown; refused?: boolean }[];
  /** Set on a model step: what it was asked. */
  prompt?: string;
  /** Set on an answered ask. */
  question?: string;
  reply?: string;
}

export interface Run extends RunRow {
  model: string;
  prompt: string;
  /** Every text message handed to the model before its first reply. */
  context?: string | null;
  reply: string | null;
  trace: Step[];
  /** Why it can pick up from where it stopped: the service stopped it, or it ran out of steps. False when it cannot. */
  carryOn?: "cut off" | "out of steps" | false;
  kind?: "turn" | "job";
  owner?: string | null;
  state?: string | null;
  parked?: string | null;
  /** The commits the run made, in its agent's memory or in its own folder. */
  commits?: RunCommit[];
  /** For a trial run, what it would have sent and did not, as JSON: a list of `Held`. Null for any other run. */
  held?: string | null;
}

/** Something a trial run would have sent. */
export interface Held {
  kind: "message" | "email" | "tool";
  /** An address like "telegram:12345", or email addresses. */
  to: string;
  subject?: string;
  text: string;
  at: string;
}

/** What a trial answers with when it ends. */
export interface Trial {
  run: string;
  job: string;
  answer?: string;
  error?: string;
  held: Held[];
  note?: string;
  steps: number;
  cost: number;
  unpriced?: number;
}

/** Where an agent's changes are: its memory, or its own folder of purpose, skills and jobs. */
export type Place = "memory" | "folder";

/** A commit a run made, as its record keeps it. */
export interface RunCommit {
  in: Place;
  id: string;
  subject: string;
}

/** One commit to an agent's memory or its own folder. Paths are inside that place. */
export interface Change extends RunCommit {
  at: string;
  /** The agent's id for what it did, or whoever this box's git says for a person. */
  by: string;
  /** The run that made it, when a run did. */
  run?: string;
  files: { path: string; status: string }[];
  /** Made by the agent since somebody last looked. */
  new: boolean;
}

/** An agent's changes, newest first. */
export interface Changes {
  /** When somebody last looked, or null when nobody has. */
  seen: string | null;
  unseen: number;
  changes: Change[];
}

export interface ParkedRun {
  id: string;
  agent: string;
  job: string;
  who: string;
  question: string;
  asked: string;
  expires: string;
  /** The answers that fit, when they can be listed. */
  options?: string[];
  /** Set when several of `options` may be picked. */
  multiple?: boolean;
}

/** One thing in an agent's folder. A folder carries what is under it. */
export interface Entry {
  name: string;
  path: string;
  dir: boolean;
  /** Bytes, for a file. */
  size?: number;
  /** When it last changed, as an ISO date. */
  modified?: string;
  children?: Entry[];
}

/** One thing out of an agent's folder: a folder answers with what is in it. */
export type Opened =
  | { path: string; dir: true; entries: Entry[] }
  | {
      path: string;
      dir: false;
      content: string;
      /** Markdown is written back from the page. Everything else is read only. */
      editable: boolean;
    };

/** One structured part of an agent's system prompt, with where it comes from. */
export interface PromptPart {
  about: string;
  source: string;
  link?: "agent" | "skills" | "tools" | "people";
  value?: string;
  text: string;
}

/** One of an agent's skills: words it reaches for when it needs them. */
export interface Skill {
  name: string;
  description: string;
  body: string;
  /** The file it is, inside the agent's folder, which is where it is written back. */
  path: string;
  /** True when loaded from a shared `settings.skills` folder rather than this agent's own `skills/`. */
  shared?: boolean;
}

/**
 * One way in or one way out. The runtime says which setting carries the
 * credentials and whether it is filled in, and never what is in it.
 */
export interface Way {
  name: string;
  does: string;
  /** The setting that carries its credentials, as a path, or empty when it needs none. */
  needs: string;
  /** Null when there is nothing to fill in. */
  ready: boolean | null;
  /** What is missing before it works, one line each, in words. Present for connections. */
  missing?: string[];
  /** Whether somebody can sign in to it from the page. */
  signIn?: boolean;
  /** Governance mode: `"shared"` (admin authenticates for all users) or `"per-user"` (each user authenticates themselves). */
  auth?: "shared" | "per-user";
  /** `"mcp"` for MCP server connections. */
  kind?: "mcp";
  /** Server URL for MCP connections. */
  url?: string;
  /** True when the MCP connection authenticates via OAuth 2.1. */
  oauth?: boolean;
  /** True when the MCP connection has a bearer token configured. */
  hasToken?: boolean;
  /** Names of custom HTTP headers configured on the MCP connection. */
  headerNames?: string[];
  /** True when this connection is written as a plain `mcpConnection({...})` in agent.ts and can be edited or removed from the UI. */
  editable?: boolean;
  /** How it was set up, as the agent's definition wrote it. Never a credential. */
  settings?: { name: string; value: string }[];
}

/** One thing an agent can do, and what the model is told it is for. */
export interface AgentTool {
  /** The name the model calls it by. */
  name: string;
  /** What the page calls it, like "Read file". Absent for a tool the agent wrote itself. */
  title?: string;
  does: string;
  /** Where it comes from, like "abilities.memory", "always" for one every agent has, or absent for the agent's own. */
  from?: string;
  /** Whether the agent has it. A tool switched off is listed, off. */
  on: boolean;
  /** Only in a conversation with its owner. */
  ownerOnly?: boolean;
  takes: { name: string; about: string; required: boolean }[];
}

/** One field of an ability or a channel, with what it is now. */
export interface OptionShown {
  name: string;
  label: string;
  about: string;
  kind: "words" | "number" | "yesno" | "list" | "pick";
  pick?: string[];
  numbers?: boolean;
  value: unknown;
  default: unknown;
  /** The file writes it as code, so it is shown and left alone. */
  code: boolean;
  required?: boolean;
}

/** One channel: a way in chloe ships, on or off for this agent, or one the agent wrote itself. */
export interface ChannelShown {
  name: string;
  label: string;
  does: string;
  on: boolean;
  /** Written by the agent in code: shown, not changed here. */
  own?: boolean;
  fields: OptionShown[];
  /** The settings that hold its tokens, and whether each is filled. Never a value. */
  secrets: { path: string; label: string; set: boolean }[];
  needs?: { name: string; missing: string[] };
  /** The file writes the whole channel as code. */
  code?: boolean;
  /** Options it has that are not fields, as the file wrote them. Never a credential. */
  settings: { name: string; value: string }[];
}

/** A ability: tools chloe adds to an agent, switched on or off in its agent.ts, some with fields. */
export interface AgentAbility {
  name: string;
  label: string;
  on: boolean;
  does: string;
  /** Every tool it can add. */
  tools: string[];
  /** The connection it works through, and what that still needs. */
  needs?: { name: string; missing: string[] };
  fields?: OptionShown[];
  /** The file writes the whole ability as code. */
  code?: boolean;
}

/** One conversation an agent is in, whichever way it is reached. */
export interface Thread {
  thread: string;
  messages: number;
  last: string;
  /** What somebody named it, or null for the name it started with. */
  label?: string | null;
  /** When it was archived, or null. */
  archived?: string | null;
  /** When it was pinned, or null. */
  pinned?: string | null;
  /** The group it is filed under, or null. */
  group?: number | null;
  /** Where it was dragged to among those pinned or in its group, or null. */
  place?: number | null;
  /** When it was shared, so anybody signed in here can read it by its link, or null. */
  shared?: string | null;
}

/** A conversation somebody shared, as anybody signed in reads it. */
export interface SharedChat {
  thread: string;
  agent: string;
  /** What it was named, or null. */
  label: string | null;
  /** The name of whoever shared it. Empty when the owner has none. */
  by: string;
  said: Said[];
}

/** A name an agent's conversations can be filed under on the page. */
export interface Group {
  id: number;
  name: string;
}

export interface Said {
  /** What forking or editing it takes. */
  id?: number;
  role: "user" | "assistant";
  content: string;
  /** When it was said. A runtime from before this was sent leaves it out. */
  at?: string;
  /** A summary of everything before it, written by /compact. */
  summary?: boolean;
  /** The run that wrote a reply, when it called a tool. Sent to the owner only. */
  run?: string;
  /** What that run's tool calls came to. */
  did?: { read: number; changed: number; ran: number; other: number; failed: number };
  /** True when this entry represents a failed run's error message. */
  failed?: boolean;
}

/** A file sent with a chat turn, as base64 without the "data:" in front. */
export interface SentFile {
  name: string;
  mediaType: string;
  data: string;
}

/** A token another system holds. The secret is only ever in the reply that made it. */
export interface Token {
  id: string;
  name: string;
  /** The one agent it reaches, when it was made for one. */
  agent?: string;
  created: string;
  lastUsed?: string;
  revoked?: string;
}

/** One file in an agent's memory, as text, for editing. */
export interface MemoryFile {
  path: string;
  dir: boolean;
  content?: string;
  bytes?: number;
  entries?: Entry[];
}

/** Source control for a memory. `repo` is false when the folder is not one. */
export type Git =
  | { repo: false }
  | {
      repo: true;
      branch: string;
      changes: { status: string; path: string }[];
      ahead: number;
      behind: number;
      upstream: string | null;
      log: { sha: string; date: string; author: string; subject: string }[];
    };

/** What /api/account says before anybody is signed in: whether there is an account yet. */
export interface Account {
  exists: boolean;
  /** A copy somebody is working on, which says so across the top of the page. */
  dev?: boolean;
  /** The folder that copy is running out of. Only a dev copy says. */
  root?: string;
}

/** Somebody an agent's web channel has had, as its owner sees them. The model never sees `ip`. */
export interface Visitor {
  id: string;
  first: string;
  last: string;
  ip: string | null;
  country: string | null;
  browser: string | null;
  facts: Record<string, string>;
  thread: string;
}

/** What somebody invited may be given on an agent. */
export type Switch = "chat" | "read" | "run" | "memory";

/** Each agent somebody invited may reach, with what they were given on it. */
export type Given = Record<string, Switch[]>;

/** Who is signed in, from /api/me: the owner, or somebody they invited. */
export type Me =
  | { owner: true; name?: string; defaultAgent?: string }
  | {
      owner: false;
      email: string;
      name: string;
      given: Given;
      /** When the owner last viewed the page as them, or null. */
      viewed?: string | null;
      /** This is the owner viewing as them, not them. */
      viewing?: boolean;
      defaultAgent?: string;
    };

/** Everybody the owner has invited, and the invitations nobody has used yet. */
export interface People {
  people: { email: string; name: string; given: Given; added: string; viewed?: string | null }[];
  invitations: { email: string; name: string; agent: string; given: Switch[]; created: string; expires: string }[];
}

/** What an invitation is for, as its page shows it. */
export interface Invitation {
  email: string;
  name: string;
  agent: string;
  /** What the agent is called on the page. */
  agentName: string;
  given: Switch[];
  /** That address already has a password here, from an earlier invitation. */
  known: boolean;
}

/** One setting as the Configuration page shows it, from /api/config/settings. A secret's value is never here. */
export interface Field {
  /** The setting as a path with dots, like "connections.google.account". */
  path: string;
  /** A password, key or token, kept in .env. */
  secret: boolean;
  set: boolean;
  /** What it is now, the default when the file does not say. */
  value?: unknown;
  /** Not said, said plainly, handed over from .env, or written as code the page leaves alone. */
  written: "default" | "file" | "env" | "code";
  /** Its name in .env, when it comes from there. */
  key?: string;
}

/** One plugin's section of the Configuration page, from /api/config/sections. */
export interface Section {
  /** The plugin's name, which is also the section's id on the page. */
  id: string;
  title: string;
  about?: string;
  /** Its settings as a form, each like one of the page's own. */
  fields: { path: string; label: string; kind?: "words" | "secret" | "switch" | "choice" | "list" | "number"; placeholder?: string; about?: string }[];
}

/** What /api/config/sections answers. */
export interface Sections {
  sections: Section[];
  /** Every value `email.provider` can take, and what to call it. */
  emailProviders: [string, string][];
  /** Every way to reach a model, in the order they are tried by default. */
  routes: string[];
}
