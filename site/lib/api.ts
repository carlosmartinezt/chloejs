// Every call the page makes. One fetch helper, and one line per route: the
// page never builds a URL anywhere else.
import { forgetTyped } from "./prefs.ts";
import type {
  Account,
  AgentSummary,
  AgentAbility,
  ChannelShown,
  AgentTool,
  Change,
  Changes,
  Entry,
  Git,
  Invitation,
  Me,
  MemoryFile,
  Opened,
  ParkedRun,
  People,
  Place,
  PromptPart,
  Run,
  RunRow,
  Said,
  SharedChat,
  Skill,
  Switch,
  Thread,
  Group,
  Way,
  Token,
  Trial,
  SentFile,
  Visitor,
  Field,
  Sections,
} from "./types.ts";

/**
 * Where the runtime answers. "/api" on the host the page came from is the usual
 * arrangement and needs nothing configured: a proxy serves the page and sends
 * /api on. A page served from somewhere else says where in index.html, and
 * main.tsx hands it over before anything is asked for.
 */
let at = "/api";

/** Point the page at a runtime. Given nothing, says where it is pointed now. */
export function serverAt(address?: string): string {
  if (address) at = address.replace(/\/+$/, "");
  return at;
}

/**
 * Where a memory file is served for the frame it is shown in: the runtime hands
 * out `/memory/<pass>` and it hangs off the same place its API does.
 */
export function frameAt(handed: string): string {
  return frameUnder(at, handed);
}

/** The same, said as one calculation, so it can be checked without moving where the page is pointed. */
export function frameUnder(base: string, handed: string): string {
  return base.replace(/\/api$/, "") + handed;
}

/** A file a reply handed over: whose agent, and its id. */
export interface ChatFileAt {
  agent: string;
  id: string;
}

/** The file an address in a reply's words names, `file:<agent>/<id>`, or undefined when it names something else. */
export function fileIn(address: string): ChatFileAt | undefined {
  const found = /^file:([\w-]+)\/([\w-]+)$/.exec(address);
  return found ? { agent: found[1], id: found[2] } : undefined;
}

/** Where the runtime serves that file. */
export function chatFileAddress({ agent, id }: ChatFileAt): string {
  return `${at}/agents/${agent}/chat/files/${id}`;
}

/**
 * The browser's timezone, so a chat tells the model the writer's date rather
 * than the server's. Empty when the browser will not say, and the runtime
 * falls back to the job's timezone.
 */
const zone = Intl.DateTimeFormat().resolvedOptions().timeZone ?? "";

/** Signing in sets the cookie a browser uses, and hands back the same value for anything that is not one. */
interface Session {
  ok: true;
  token: string;
}

/**
 * Thrown when the server says there is no session. The page shows the way in
 * rather than the words: a 401 is an address to go to, not an error to read.
 */
export class NeedsSignIn extends Error {
  constructor() {
    super("Sign in first.");
  }
}

/**
 * What to say when a call comes back with nothing. A page pointed at another
 * runtime can be newer than it, so a route this page asks for may not exist
 * there. That is worth saying plainly rather than showing somebody the number
 * 404.
 */
export const missing = (error: Error, what: string): string =>
  /\b404\b|not found|not here/i.test(error.message)
    ? `This runtime does not answer for ${what}. It is running a chloe from before this page asked for it.`
    : error.message;

/** Where an agent's memory is answered. */
const memoryOf = (agent: string) => `/agents/${agent}/memory`;

/** The calls the login itself makes: a 401 from one of these is a wrong password. */
const GETTING_IN = ["/account", "/login", "/link", "/password/forgotten"];
const gettingIn = (path: string): boolean =>
  GETTING_IN.includes(path) || path.startsWith("/invitations/") || path.startsWith("/passwords/");

/** The runtime, or a proxy in front of it, answered with an error. */
export class CallFailed extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

/** The runtime no longer holds an answer: it restarted, or it was collected long ago. What was said is in the conversation. */
export class AnswerGone extends Error {}

export async function call<T>(path: string, body?: unknown): Promise<T> {
  const response = await fetch(`${at}${path}`, {
    // Named rather than left to the default, because a page and a runtime on
    // two hosts of one site still have to carry the session between them.
    credentials: "include",
    ...(body === undefined ? {} : {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    }),
  });
  if (!response.ok) {
    const answer = (await response.json().catch(() => ({}))) as { error?: string };
    if (response.status === 401 && !gettingIn(path)) throw new NeedsSignIn();
    throw new CallFailed(answer.error ?? `${response.status}`, response.status);
  }
  return response.json() as Promise<T>;
}

/** What a chat message comes to. */
export interface Answer {
  runId: string;
  text: string;
  cost: number;
  unpriced?: number;
  buttons?: { label: string; sends: string }[];
  multiple?: boolean;
  /** Taken into the reply already going in this conversation, which answers it. Nothing else is said. */
  joined?: boolean;
  /** The messages the turn kept, oldest first. */
  kept?: { id: number; role: "user" | "assistant" }[];
}

/**
 * Waits for the answer to a message sent with the start route. A connection
 * that drops or a proxy's error says nothing about the reply, which goes on
 * without this page, so those are tried again for as long as the page is open.
 * Throws `AnswerGone` when the runtime no longer holds it.
 */
export async function collectAnswer(agent: string, id: string, wait = (ms: number) => new Promise((done) => setTimeout(done, ms))): Promise<Answer> {
  for (let tries = 0; ; tries++) {
    await wait(Math.min(1000, 100 * 2 ** tries));
    const said = await call<Answer & { going?: boolean; failed?: string }>(`/agents/${agent}/chat/answers/${id}`).catch((error: Error) => {
      if (error instanceof CallFailed && error.status === 404) throw new AnswerGone("That answer is no longer held.");
      if (error instanceof NeedsSignIn || (error instanceof CallFailed && error.status < 500)) throw error;
      return { going: true, failed: undefined } as Answer & { going?: boolean; failed?: string };
    });
    if (said.failed) throw new Error(said.failed);
    if (!said.going) return said;
  }
}

export const api = {
  /** Every route the server answers, with what each does and who may call it. Answered without a session. */
  routes: () => call<RouteDoc[]>(""),
  /** Whether this copy has a password yet, so the page knows which form to show. Answered without a session. */
  account: () => call<Account>("/account"),
  /** The owner signs in with the password, and their name when they chose one. Somebody invited gives their email with theirs. */
  signIn: (email: string, password: string) => call<Session>("/login", { email, password }),
  /** Answered without a session: whether a forgotten password can be mailed a link, and asking for one. */
  canMailPassword: () => call<{ mails: boolean }>("/password/forgotten"),
  forgotPassword: (email: string) => call<{ ok: true }>("/password/forgotten", { email }),
  /** The code from a link the runtime printed, swapped for a session. Each works once. */
  link: (code: string) => call<Session>("/link", { code }),
  /** The first password, from a browser already signed in. */
  setup: (password: string) => call<{ ok: true }>("/setup", { password }),
  signOut: () =>
    call<{ ok: true }>("/logout", {}).then((out) => {
      forgetTyped();
      return out;
    }),
  /** The owner's name, which signing in asks for, or "". */
  ownName: () => call<{ name: string }>("/account/name"),
  /** A new password, a new name ("" takes it away), or both, given the current password. A new password signs every other browser out. */
  changeAccount: (current: string, change: { password?: string; name?: string }) => call<{ ok: true }>("/account/change", { current, ...change }),
  /** Who is signed in: the owner, or somebody invited, with what they were given. */
  me: () => call<Me>("/me"),
  agents: () => call<AgentSummary[]>("/agents"),
  /** Makes an agent. Answers once it is listed. */
  makeAgent: (agent: { id: string; name: string; model?: string }) => call<{ id: string }>("/agents", agent),
  /** Removes an agent from chloe.config.ts and deletes its agents/<id>/ folder. */
  deleteAgent: (id: string) => call<{ deleted: string }>(`/agents/${id}/delete`, {}),
  agent: (id: string) => call<AgentSummary>(`/agents/${id}`),
  /** The models somebody may pick (for that agent, or globally when omitted). */
  models: (agent?: string) =>
    call<{ model: string; route: string }[]>(agent ? `/models?agent=${encodeURIComponent(agent)}` : "/models"),
  /** Changes the model in the agent's agent.ts, and whether it is on Auto or Best available. */
  ownModel: (agent: string, change: { model?: string; auto?: boolean; best?: boolean }) => call<AgentSummary>(`/agents/${agent}/own-model`, change),
  /** Changes the name, identity, effort, or stopWhen step count in the agent's agent.ts. */
  changeMeta: (agent: string, change: { name?: string; identity?: string; effort?: string; stopSteps?: number | null }) =>
    call<AgentSummary>(`/agents/${agent}/meta`, change),
  /** Picks a model for "routine:<id>" or "chat:<thread>". An empty model takes the pick back. */
  pickModel: (agent: string, scope: string, model: string) => call<AgentSummary>(`/agents/${agent}/model`, { scope, model }),
  health: () => call<{ agents: string[]; running: string[] }>("/health"),
  runs: (limit = 60, agent?: string) =>
    call<RunRow[]>(`/runs?limit=${limit}${agent ? `&agent=${encodeURIComponent(agent)}` : ""}`),
  log: (agent: string, limit = 60) => call<RunRow[]>(`/agents/${agent}/log?limit=${limit}`),
  run: (id: string) => call<Run>(`/runs/${id}`),
  parked: () => call<ParkedRun[]>("/parked"),
  archive: (id: string, archived: boolean) => call<{ id: string; archived: string | null }>(`/runs/${id}/archive`, { archived }),
  answer: (id: string, text: string) => call<unknown>(`/runs/${id}/answer`, { text }),
  /** Pick up a job's prompt the service stopped in the middle of, in the same run. */
  carryOn: (id: string) => call<{ carrying: string }>(`/runs/${id}/carry-on`, {}),
  fire: (agent: string, routine: string) => call<unknown>(`/agents/${agent}/routine/${routine}`, {}),
  /** Runs a routine as a trial and answers when it ends, with what it held back. */
  tryOut: (agent: string, routine: string) => call<Trial>(`/agents/${agent}/trial/${routine}`, {}),
  /** Read a routine's structured fields and prompt/code source for editing. */
  readRoutine: (agent: string, routine: string) =>
    call<{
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
    }>(`/agents/${agent}/routines/file?routine=${encodeURIComponent(routine)}`),
  createRoutine: (
    agent: string,
    routine: {
      id: string;
      kind?: "prompt" | "code";
      description?: string;
      cron?: string;
      timezone?: string;
      model?: string;
      effort?: string;
      prompt?: string;
      code?: string;
    },
  ) => call<{ path: string; agent: AgentSummary }>(`/agents/${agent}/routines`, routine),
  updateRoutine: (
    agent: string,
    routine: {
      routine: string;
      id?: string;
      description?: string;
      cron?: string;
      timezone?: string;
      model?: string;
      effort?: string;
      prompt?: string;
      code?: string;
    },
  ) => call<{ path: string; agent: AgentSummary }>(`/agents/${agent}/routines/update`, routine),
  deleteRoutine: (agent: string, path: string) =>
    call<{ deleted: string; agent: AgentSummary }>(`/agents/${agent}/routines/delete`, { path }),
  files: (agent: string) => call<Entry[]>(`/agents/${agent}/files`),
  /** `path` is the file the words are in, when they are in one and not written into the agent's definition. */
  purpose: (agent: string) => call<{ text: string; path?: string }>(`/agents/${agent}/purpose`),
  prompt: (agent: string) => call<{ text: string; purpose: string; parts?: PromptPart[] }>(`/agents/${agent}/prompt${zone ? `?timeZone=${encodeURIComponent(zone)}` : ""}`),
  agentSkills: (agent: string) => call<Skill[]>(`/agents/${agent}/skills`),
  createSkill: (agent: string, skill: { name: string; description?: string; body?: string }) =>
    call<{ path: string; skills: Skill[] }>(`/agents/${agent}/skills`, skill),
  deleteSkill: (agent: string, path: string) =>
    call<{ deleted: string; skills: Skill[] }>(`/agents/${agent}/skills/delete`, { path }),
  agentTools: (agent: string) => call<AgentTool[]>(`/agents/${agent}/tools`),
  abilities: (agent: string) => call<AgentAbility[]>(`/agents/${agent}/abilities`),
  /** Switch an ability on or off in the agent's agent.ts, and get every ability and tool back as it now loads. */
  setAbility: (agent: string, change: { name: string; on?: boolean; set?: Record<string, unknown> }) =>
    call<{ abilities: AgentAbility[]; tools: AgentTool[] }>(`/agents/${agent}/abilities`, change),
  /** Switch one tool off or on, in the agent's agent.ts, and get every ability and tool back as it now loads. */
  setTool: (agent: string, name: string, on: boolean) =>
    call<{ abilities: AgentAbility[]; tools: AgentTool[] }>(`/agents/${agent}/tools`, { name, on }),
  channels: (agent: string) => call<ChannelShown[]>(`/agents/${agent}/channels`),
  /** Switch a channel, fill in its options, or give it its tokens, and get every channel back as the agent now loads. */
  setChannel: (agent: string, change: { name: string; on?: boolean; set?: Record<string, unknown>; secrets?: Record<string, string> }) =>
    call<ChannelShown[]>(`/agents/${agent}/channels`, change),
  connections: (agent: string) => call<Way[]>(`/agents/${agent}/connections`),
  /** Add or update an MCP server connection on an agent (secrets go into .env). */
  saveConnection: (
    agent: string,
    spec: {
      name: string;
      url: string;
      does?: string;
      oauth?: boolean;
      auth?: "shared" | "per-user";
      token?: string;
      clearToken?: boolean;
      headers?: Record<string, string>;
      tools?: string[];
      replace?: boolean;
    },
  ) => call<{ connections: Way[]; tools: AgentTool[] }>(`/agents/${agent}/connections`, spec),
  /** Remove an editable MCP server connection from an agent. */
  removeConnection: (agent: string, name: string) =>
    call<{ connections: Way[]; tools: AgentTool[] }>(`/agents/${agent}/connections/${encodeURIComponent(name)}/remove`, {}),
  /** Start a connection's sign-in: what to tell the person, and the link to open, sent as it is. */
  startSignIn: (agent: string, name: string) =>
    call<{ say: string; link?: string; code?: string }>(`/agents/${agent}/connections/${encodeURIComponent(name)}/sign-in`, {}),
  /** Finish it with the code, or the address the browser landed on. */
  finishSignIn: (agent: string, name: string, answer: string) =>
    call<{ said: string }>(`/agents/${agent}/connections/${encodeURIComponent(name)}/finish`, { answer }),
  file: (agent: string, path: string) =>
    call<Opened>(`/agents/${agent}/file?path=${encodeURIComponent(path)}`),
  save: (agent: string, path: string, content: string) =>
    call<{ path: string; bytes: number }>(`/agents/${agent}/file`, { path, content }),
  threads: (agent: string) => call<Thread[]>(`/agents/${agent}/threads`),
  /** What a chat with that agent understands after a "/": one per job, then /models and /clear. */
  commands: (agent: string) => call<{ command: string; description: string }[]>(`/agents/${agent}/commands`),
  visitors: (agent: string) => call<Visitor[]>(`/agents/${agent}/web/visitors`),
  said: (thread: string) => call<Said[]>(`/threads/${encodeURIComponent(thread)}`),
  renameThread: (thread: string, label: string) =>
    call<{ thread: string; label: string | null }>(`/threads/${encodeURIComponent(thread)}/rename`, { label }),
  archiveThread: (thread: string, archived: boolean) =>
    call<{ thread: string; archived: string | null }>(`/threads/${encodeURIComponent(thread)}/archive`, { archived }),
  shareThread: (thread: string, shared: boolean) =>
    call<{ thread: string; shared: string | null }>(`/threads/${encodeURIComponent(thread)}/share`, { shared }),
  shared: (thread: string) => call<SharedChat>(`/shared/${encodeURIComponent(thread)}`),
  pinThread: (thread: string, pinned: boolean) =>
    call<{ thread: string; pinned: string | null }>(`/threads/${encodeURIComponent(thread)}/pin`, { pinned }),
  /** Files it under a group, or under none with null. */
  groupThread: (thread: string, group: number | null) =>
    call<{ thread: string; group: number | null }>(`/threads/${encodeURIComponent(thread)}/group`, { group }),
  /** Sees the page as somebody invited sees it, and back. A whole load follows each, as with signing in. */
  viewAs: (email: string) => call<{ viewing: string }>("/people/view", { email }),
  stopViewing: () => call<{ ok: true }>("/people/view/stop", {}),
  /** Puts conversations in this order, among those pinned or in one group. */
  orderThreads: (agent: string, threads: string[]) => call<{ threads: string[] }>(`/agents/${agent}/order`, { threads }),
  groups: (agent: string) => call<Group[]>(`/agents/${agent}/groups`),
  makeGroup: (agent: string, name: string) => call<Group>(`/agents/${agent}/groups`, { name }),
  renameGroup: (agent: string, id: number, name: string) => call<Group>(`/agents/${agent}/groups/${id}/rename`, { name }),
  deleteGroup: (agent: string, id: number) => call<{ deleted: number }>(`/agents/${agent}/groups/${id}/delete`, {}),
  forget: (thread: string) => call<unknown>(`/threads/${encodeURIComponent(thread)}/forget`, {}),
  /** A new conversation with what was said up to and including message `through`. */
  fork: (thread: string, through: number) =>
    call<{ thread: string; messages: number }>(`/threads/${encodeURIComponent(thread)}/fork`, { through }),
  /**
   * Files go into the agent's memory, and the message keeps a line showing each. The browser's timezone goes too, so the model is told the writer's date.
   * `replaces` is the id of a message of theirs this one is an edit of: it and everything after it are taken back first.
   */
  say: async (agent: string, prompt: string, thread: string, files: SentFile[] = [], replaces?: number) => {
    const { answer } = await call<{ answer: string }>(`/agents/${agent}/chat/start`, {
      prompt,
      thread,
      ...(zone ? { timeZone: zone } : {}),
      ...(files.length ? { files } : {}),
      ...(replaces !== undefined ? { replaces } : {}),
    });
    return collectAnswer(agent, answer);
  },

  /** What .env sets, by name. A value goes in and never comes back out. */
  keys: () => call<Key[]>("/keys"),
  setKeys: (lines: string) => call<Key[]>("/keys", { lines }),
  removeKey: (name: string) => call<Key[]>(`/keys/${encodeURIComponent(name)}/remove`, {}),
  /** chloe.config.ts. A save that would not load or type check is put back, and the reason is the error. */
  config: () => call<{ text: string }>("/config"),
  saveConfig: (text: string) => call<{ ok: true }>("/config", { text }),
  /** Each setting the Configuration page changes, as chloe.config.ts says it. */
  fields: () => call<Field[]>("/config/settings"),
  /** Several settings in one save. null puts the default back. A secret goes into .env. */
  changeSettings: (changes: { path: string; value: unknown }[]) => call<Field[]>("/config/settings", { changes }),
  /** Each plugin's section of the Configuration page, and the words a setting may be that plugins add. */
  sections: () => call<Sections>("/config/sections"),

  /** Tokens, for another system. The secret comes back once, when it is made. */
  tokens: () => call<Token[]>("/tokens"),
  makeToken: (name: string, agent?: string) => call<Token & { secret: string }>("/tokens", { name, ...(agent && { agent }) }),
  revokeToken: (id: string) => call<Token>(`/tokens/${id}/revoke`, {}),

  /** People the owner invites. The link to send comes back once, when it is made: nothing is mailed. */
  people: () => call<People>("/people"),
  invite: (email: string, name: string, agent: string, given: Switch[]) =>
    call<{ code: string; path: string }>("/people", { email, name, agent, given }),
  changePerson: (email: string, agent: string, given: Switch[]) => call<People>("/people/change", { email, agent, given }),
  removePerson: (email: string, agent: string) => call<People>("/people/remove", { email, agent }),
  /** A link for somebody in to choose a new password. Comes back once, like an invitation's. */
  passwordLink: (email: string) => call<{ code: string; path: string }>("/people/password", { email }),
  /** Answered without a session: what an invitation is for, and taking it, which signs this browser in. */
  invitation: (code: string) => call<Invitation>(`/invitations/${encodeURIComponent(code)}`),
  accept: (code: string, password: string, name: string) =>
    call<Session>(`/invitations/${encodeURIComponent(code)}/accept`, { password, name }),
  /** Answered without a session: whose a password link is, and taking it, which sets the new one and signs this browser in. */
  passwordFor: (code: string) => call<{ email: string; name: string }>(`/passwords/${encodeURIComponent(code)}`),
  newPassword: (code: string, password: string) => call<Session>(`/passwords/${encodeURIComponent(code)}`, { password }),

  /** Where an agent remembers things. Every agent has one. */
  memory: (agent: string) => call<Entry[]>(`${memoryOf(agent)}`),
  memoryFile: (agent: string, path: string) =>
    call<MemoryFile>(`${memoryOf(agent)}/file?path=${encodeURIComponent(path)}`),
  saveMemory: (agent: string, path: string, content: string) =>
    call<{ path: string; bytes: number }>(`${memoryOf(agent)}/file`, { path, content }),
  renameMemory: (agent: string, from: string, to: string) =>
    call<{ from: string; to: string }>(`${memoryOf(agent)}/rename`, { from, to }),
  deleteMemory: (agent: string, path: string) => call<{ deleted: string }>(`${memoryOf(agent)}/delete`, { path }),
  /** A pass to show that memory's files in a frame. It runs out in ten minutes. */
  memoryPass: (agent: string) => call<{ pass: string; at: string }>(`${memoryOf(agent)}/pass`),
  memoryLog: (agent: string, limit = 200) => call<MemoryRead[]>(`/agents/${agent}/memory/log?limit=${limit}`),
  git: (agent: string) => call<Git>(`/agents/${agent}/memory/git`),
  commit: (agent: string, message: string) =>
    call<{ commit: string; files: number }>(`/agents/${agent}/memory/git/commit`, { message }),
  push: (agent: string) => call<{ pushed: number; upstream: string; url?: string }>(`/agents/${agent}/memory/git/push`, {}),
  pull: (agent: string) => call<{ output: string }>(`/agents/${agent}/memory/git/pull`, {}),

  /** What an agent changed, in its memory and its own folder. `path` is one file's history. */
  changes: (agent: string, { place, path, limit = 50 }: { place?: Place; path?: string; limit?: number } = {}) =>
    call<Changes>(
      `/agents/${agent}/changes?limit=${limit}${place ? `&in=${place}` : ""}${path ? `&path=${encodeURIComponent(path)}` : ""}`,
    ),
  change: (agent: string, place: Place, id: string) => call<Change & { diff: string }>(`/agents/${agent}/changes/${id}?in=${place}`),
  seen: (agent: string) => call<{ seen: string }>(`/agents/${agent}/changes/seen`, {}),
  undo: (agent: string, place: Place, id: string) =>
    call<{ id?: string; files: string[] }>(`/agents/${agent}/changes/${id}/undo`, { in: place }),
};

/** A name .env sets, and whether chloe.config.ts hands it over as process.env.<name>. */
export interface Key {
  name: string;
  inConfig: boolean;
}

/** One line of a memory's audit log. */
export interface MemoryRead {
  at: string;
  what: "read" | "write" | "list" | "serve" | "rename" | "delete" | "commit" | "push" | "pull" | "history" | "undo";
  path: string;
  from: string;
  bytes?: number;
}

/** One route out of GET /api. */
export interface RouteDoc {
  method: string;
  path: string;
  does: string;
  takes?: string;
  who: "anybody" | "account or token" | "account";
  needsApiChannel?: boolean;
}

/** What the runtime at the other end can do. The page asks rather than assumes. */
export interface Serves {
  agents: boolean;
  tokens: boolean;
  people: boolean;
}

/** What to assume when the runtime cannot say: all of it. */
export const EVERYTHING: Serves = { agents: true, tokens: true, people: true };

/** Read from GET /api, the list of routes the runtime answers. */
export function servesFrom(routes: { method: string; path: string }[]): Serves {
  const has = (path: string) => routes.some((one) => one.method === "GET" && one.path === `/api${path}`);
  return { agents: has("/agents"), tokens: has("/tokens"), people: has("/people") };
}
