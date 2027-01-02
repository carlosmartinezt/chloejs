// Every route is in this file, so what is reachable from outside is this file
// and nothing else, plus whatever paths a running channel answers. It binds
// `serve.host` in settings, loopback unless somebody says otherwise. Every
// address that is not /api is the page: an installed one, or the runtime's own
// (see page.ts).
//
// The routes are a list rather than a run of ifs, because the docs at GET /api
// are generated from that list. A route nobody wrote down is a route nobody
// documented, and a documented route that does not exist is worse than either.
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { createServer as createSecureServer } from "node:https";
import { createServer as createPortHolder, type Server as PortHolder, type Socket } from "node:net";
import { networkInterfaces } from "node:os";
import { relative } from "node:path";

import { z } from "zod";

import { db, RUN_COLUMNS } from "#chloe/core/db";
import { readEnvFile, writeEnv } from "#chloe/core/env";
import { ROUTES, settings } from "#chloe/core/settings";
import { allSkillsFor, fromMarkdown, hasChannel, type Agent, type ChannelRoute, type Job } from "#chloe/load/load";
import { tryJob, type Clock } from "#chloe/core/clock";
import { PURPOSE_HERE, alwaysOnTools, ownerPromptParts } from "#chloe/core/turn";
import { AUTO, BEST, choices, choose, chosen, modelFor, type Scope } from "#chloe/model/choices";
import { commands } from "#chloe/channels/shared";
import { branch, current, cut, forget } from "#chloe/model/memory";
import { models, quickFor } from "#chloe/model/model";
import { nameThread } from "#chloe/model/naming";
import { chatFileFor, chatFileHeaders, keepChatFile, sharedChatFile } from "#chloe/services/chatFilesService";
import { agentChange, agentChanges, agentSeen, agentUndo, placeOf } from "./changes.ts";
import { changeAgentMeta, changeChannel, changeAbility, changeModel, changeSettings, changeTool, configFields, configText, InCode, keysUsed, reloadAgent, removeMcpConnection, saveConfig, saveMcpConnection, stopWhenOf } from "./config.ts";
import { createRoutine, createSkill, deleteRoutine, deleteSkill, editable, open, readRoutineFile, save, tree, updateRoutine } from "./files.ts";
import {
  memoryCommit,
  memoryDelete,
  memoryGit,
  memoryLabel,
  memoryLog,
  memoryOpen,
  memoryPull,
  memoryPush,
  memoryRaw,
  memoryRename,
  memorySave,
  memoryTree,
  record,
} from "./memory.ts";
import type { Certificate } from "./certificate.ts";
import { checkPass, makePass } from "./pass.ts";
import { BadRequest, NotFound, Refused } from "./errors.ts";
import { channelsOf, connectionsOf, abilityNames, abilitiesOf, signInOf, toolsOf } from "./inside.ts";
import { describe } from "#chloe/timer/every";
import {
  askedForPasswordLink,
  type Caller,
  caller,
  changeAccount,
  firstPassword,
  from,
  memberSession,
  hasPassword,
  overHttps,
  ownName,
  setCookie,
  viewCookie,
  signIn,
  signInMember,
  signInWithLink,
} from "./login.ts";
import { asPerson } from "#chloe/core/person";
import {
  accept,
  change,
  invitation,
  invite,
  newPassword,
  passwordLink,
  passwordLinkFor,
  passwordLinkJustMade,
  lastViewed,
  people,
  person,
  recordView,
  remove,
  SWITCHES,
  type Given,
  type Switch,
} from "./people.ts";
import { makeToken, revokeToken, tokens } from "./tokens.ts";
import { signedInFrom } from "#chloe/core/alerts";
import { PLUGINS } from "#chloe/plugins/index";
import { providers } from "#chloe/services/emailService";
import { servePage } from "./page.ts";
import { deleteAgent, makeAgent } from "./newAgent.ts";
import { handleMcp } from "./mcp.ts";
import { receive } from "#chloe/channels/shared";
import { answer, checkArgs, parkedRuns } from "#chloe/core/steps";
import { canCarryOn, carryOnReply, replyGoing, stopReply, stopped } from "#chloe/core/turn";

/**
 * The address a program on this machine reaches the port at: `serve.host` and
 * `serve.port` in settings, with loopback in place of a host that means every
 * address, because "0.0.0.0" is somewhere to listen and not somewhere to call.
 */
export function ownAddress(): string {
  const { host, port } = settings.serve;
  const reach = host === "0.0.0.0" || host === "::" || host === "" ? "127.0.0.1" : host;
  return `http://${reach.includes(":") ? `[${reach}]` : reach}:${port}`;
}

/**
 * The address another computer opens the page at under `npx chloe --remote`:
 * the one this SSH session came in on, which the person's own computer can
 * reach, or else this machine's first address that is not loopback.
 */
export function remoteAddress(): string {
  const reach =
    process.env.SSH_CONNECTION?.split(" ")[2] ||
    Object.values(networkInterfaces())
      .flat()
      .find((one) => one && !one.internal && one.family === "IPv4")?.address ||
    "127.0.0.1";
  return `https://${reach.includes(":") ? `[${reach}]` : reach}:${settings.serve.port}`;
}

export interface Context {
  agent(id: string): Agent;
  agents(): Map<string, Agent>;
  clock: Clock;
  body: typeof body;
  json(response: ServerResponse, value: unknown, status?: number): void;
}

/** Everything one route handler is given. */
export interface At {
  request: IncomingMessage;
  response: ServerResponse;
  url: URL;
  /** Whatever the `:parts` of this route's path caught. */
  params: Record<string, string>;
  context: Context;
  who: Caller;
}

/**
 * One route. It carries its own documentation because GET /api is generated
 * from this list: a route and the line describing it cannot drift apart when
 * they are the same object.
 *
 *   path             like `/api/agents/:id/log`. A `:part` matches one segment.
 *   open             answered without a session or a token.
 *   token            a token may call it. Without this, only the account may.
 *   needsApiChannel  for a token, only when that agent binds an api channel.
 *   member            what somebody the owner invited needs on the agent the
 *                    path names: "chat", "read" or "run". "filtered" on a
 *                    route whose handler answers them only what they may see.
 *                    Without it, the route is never theirs: everything that
 *                    changes something, and everything that is no agent's.
 *   origins          the sites whose pages may call it from a browser. Asked
 *                    first (OPTIONS), and checked on the call itself, which
 *                    is refused from any other. A route without it answers
 *                    no page on another site.
 */
export interface Route {
  method: "GET" | "POST";
  path: string;
  does: string;
  takes?: string;
  open?: boolean;
  token?: boolean;
  needsApiChannel?: boolean;
  member?: Switch | "filtered";
  origins?(at: Pick<At, "params" | "context">): string[];
  /** The headers a page on one of `origins` may send, besides content-type. */
  headers?: string[];
  handle(at: At): Promise<void> | void;
}

/** Whether this caller may see that agent at all: anybody but a member who was not let in to it. */
function sees(who: Caller, agent: string): boolean {
  return who?.kind !== "member" || Object.hasOwn(who.given, agent);
}

/** Whether this caller may have `what` on that agent: always, unless it is a member who was not given it. */
function may(who: Caller, agent: string, what: Switch): boolean {
  return who?.kind !== "member" || (who.given[agent] ?? []).includes(what);
}

/** The agents a member may read the runs of, or null for anybody who is not a member. */
function readable(who: Caller): string[] | null {
  if (who?.kind !== "member") return null;
  return Object.keys(who.given).filter((agent) => may(who, agent, "read"));
}

/**
 * The email a member's runs are under, or null for anybody who is not a member.
 * A turn's owner is "<channel>:<who wrote>", and a member writes as their email.
 */
function memberOf(who: Caller): string | null {
  return who?.kind === "member" ? who.email : null;
}

/** The part of a run's owner after its channel, lowercased: a member's email. */
const OWNED_BY = "lower(substr(owner, instr(owner, ':') + 1))";

/**
 * What somebody invited says and does is theirs: the owner and a token read it
 * only by viewing as them (`viewing` on the caller), which is recorded.
 */
const NOT_INVITED = `(owner is null or ${OWNED_BY} not in (select email from people))`;

/** Whether a run is somebody invited's. */
const someonesRun = (id: string): boolean => !db.prepare(`select 1 from runs where id = ? and ${NOT_INVITED}`).get(id);

/**
 * The conversation, when this caller may have it. A member's are the ones whose
 * owner is their email, and with `claim` one nobody has said anything in
 * becomes theirs. Anybody else may have any. One that is not theirs is
 * answered as if it did not exist.
 */
/** What a reply's tool calls came to, counted from the kind each tool says it is. */
interface Did {
  read: number;
  changed: number;
  ran: number;
  other: number;
  failed: number;
}

const READS = new Set(["read", "list", "search", "fetch"]);
const CHANGES = new Set(["write", "edit"]);

/** For each of `runs` that called a tool, what its calls came to. */
function stepsOf(runs: string[]): Map<string, Did> {
  const found = new Map<string, Did>();
  if (runs.length === 0) return found;
  const rows = db.prepare(`select id, trace from runs where id in (${runs.map(() => "?").join(", ")})`).all(...runs) as { id: string; trace: string }[];
  for (const row of rows) {
    const did: Did = { read: 0, changed: 0, ran: 0, other: 0, failed: 0 };
    for (const step of JSON.parse(row.trace) as { tool?: string; kind?: string; failed?: unknown; refused?: boolean }[]) {
      if (!step.tool) continue;
      if (step.failed || step.refused) did.failed++;
      else if (READS.has(step.kind ?? "")) did.read++;
      else if (CHANGES.has(step.kind ?? "")) did.changed++;
      else if (step.kind === "run") did.ran++;
      else did.other++;
    }
    if (did.read + did.changed + did.ran + did.other + did.failed > 0) found.set(row.id, did);
  }
  return found;
}

function threadFor(who: Caller, thread: string, claim = false): string {
  if (who?.kind !== "member") {
    if (db.prepare("select 1 from threads where thread = ? and owner in (select email from people)").get(thread)) throw new NotFound("No such conversation.");
    return thread;
  }
  if (claim && !db.prepare("select 1 from messages where thread = ? limit 1").get(thread)) {
    db.prepare("insert into threads (thread, owner) values (?, ?) on conflict (thread) do nothing").run(thread, who.email);
  }
  const row = db.prepare("select owner from threads where thread = ?").get(thread) as { owner: string | null } | undefined;
  if (row?.owner !== who.email) throw new NotFound("No such conversation.");
  return thread;
}

/**
 * Where the chat route keeps a caller's conversation: a token's apart from the
 * ones a person started, and a member's only when it is theirs (`claim` makes
 * an unused one theirs). Empty for the account's chat with no thread.
 */
function chatThread(agent: string, thread: string | undefined, who: Caller, claim = false): string {
  if (who?.kind === "token") return thread ? `${agent}/api-${thread}` : "";
  if (who?.kind === "member") return threadFor(who, `${agent}/${thread ? thread.slice(thread.indexOf("/") + 1) : randomUUID()}`, claim);
  return thread ? threadFor(who, thread) : "";
}

/** Where a person's last pick on the page is kept. Nothing for a token, which has no page. */
function personScope(who: Caller): Scope | undefined {
  if (who?.kind === "token") return undefined;
  return `person:${who?.kind === "member" ? who.email : "owner"}`;
}

/**
 * An agent's configuration as one caller reads it: `mine` is the model their new
 * chats start on when they picked one, and somebody invited sees the picks of
 * their own conversations and nobody else's.
 */
function summaryFor(agent: Agent, who: Caller) {
  const all = summary(agent);
  const scope = personScope(who);
  const owns = (thread: string) => (db.prepare("select owner from threads where thread = ?").get(thread) as { owner: string | null } | undefined)?.owner === (who as { email: string }).email;
  return {
    ...all,
    mine: scope && chosen(agent.id, scope),
    chosen: who?.kind === "member" ? all.chosen.filter((one) => one.scope.startsWith("chat:") && owns(one.scope.slice(5))) : all.chosen,
  };
}

/** Names a conversation, or with an empty label gives it back the name it started with. */
function label(thread: string, label: string): void {
  db.prepare("insert into threads (thread, label) values (?, ?) on conflict (thread) do update set label = excluded.label").run(thread, label || null);
}

/** Why a member may not have this route, or nothing when they may. */
function refusedMember(route: Route, params: Record<string, string>, given: Given): string | undefined {
  if (route.member === "filtered") return undefined;
  if (!route.member || !params.id) return "That is the owner's.";
  const theirs = given[params.id];
  if (!theirs) return `There is no agent called ${JSON.stringify(params.id)}.`;
  return theirs.includes(route.member) ? undefined : `You have not been given ${route.member} on ${params.id}. Its owner can allow it.`;
}

/** A picture a guest sends on a web chat, as base64. Only the kinds every model route reads. */
export const Picture = z.object({
  name: z.string().trim().min(1).max(200),
  mediaType: z.enum(["image/png", "image/jpeg", "image/gif", "image/webp"]),
  data: z.string().min(1),
});

/** The most files one chat turn takes. */
const FILES_AT_ONCE = 4;

/** The largest file a chat turn takes, in bytes, as the channels take by default. */
const LARGEST_SENT = 10 << 20;

/** A file sent with a chat turn, as base64: any kind, which the runtime sorts out (`saved()` in `channels/shared.ts`). */
const SentFile = z.object({
  name: z.string().trim().min(1).max(200),
  mediaType: z.string().trim().max(200).default(""),
  data: z
    .string()
    .min(1)
    .max(Math.ceil(LARGEST_SENT / 3) * 4, `A file can be ${LARGEST_SENT >> 20} MB at most.`),
});

/** Whether an agent has opted in to being reached by another system. */
function onTheApi(agent: Agent): boolean {
  return hasChannel(agent, "api");
}

/** One agent's configuration, the same shape from the list and from its own route. */
export function summary(agent: Agent) {
  const stopWhen = stopWhenOf(agent);
  return {
    id: agent.id,
    name: agent.name,
    identity: agent.identity,
    /** How hard the model thinks, from its agent.ts. */
    effort: agent.effort,
    /** Step limit from `stopWhen: isStepCount(n)` in agent.ts, or "code" when custom. */
    stopSteps: typeof stopWhen === "number" ? stopWhen : undefined,
    stopWhenCode: stopWhen === "code" ? true : undefined,
    /** What its runs go to. */
    model: modelFor(agent),
    /** What its definition names. */
    declaredModel: agent.model,
    /** Whether its definition puts it on Auto. */
    auto: Boolean(agent.auto),
    /** Whether its definition says best available. */
    best: Boolean(agent.best),
    /** The quick model Auto hands an easy message, when it has one. */
    quick: quickFor(agent.model),
    /** Every choice made on the fly: for one job, or for one chat. */
    chosen: choices(agent.id),
    channels: agent.channels.map((one) => one.name).sort(),
    /** Whether a token may chat to it or run its jobs. */
    api: onTheApi(agent),
    /** What the site calls its memory. Every agent has one. */
    memory: memoryLabel(agent),
    tools: Object.keys(agent.tools ?? {}).sort(),
    /** What the page calls each tool that has a title of its own. */
    titles: Object.fromEntries(
      [...alwaysOnTools(agent).map((one) => [one.name, one.tool] as const), ...Object.entries(agent.tools ?? {})].flatMap(([name, one]) =>
        (one as { title?: string }).title ? [[name, (one as { title: string }).title]] : [],
      ),
    ),
    /** Every ability, and whether it is on. */
    abilities: abilityNames(agent),
    /** Where each tool it did not write itself comes from, like "abilities.memory". */
    toolsFrom: agent.toolsFrom ?? {},
    skills: agent.skills.map((s) => s.name),
    routines: agent.jobs.map((s) => ({
      id: s.id,
      description: s.description,
      cron: s.cron,
      // In words when it is one every() could have written, like "weekdays at 09:30 UTC".
      when: s.cron ? describe(s.cron, s.timezone) : undefined,
      timezone: s.timezone,
      // A routine made of code has no model until one of its steps asks for one.
      model: s.run ? "code" : modelFor(agent, s),
      code: Boolean(s.run),
      // The channels that hand it every message, for a routine only they start.
      channels: s.channels,
      files: s.files,
      editable: Boolean(s.sourceFile || s.files.some((f) => /^(?:routines|jobs)\/[^/]+\.(?:md|ts)$/.test(f))),
      deletable: Boolean(!s.sourceFile && s.files.some((f) => /^routines\/[^/]+\.(?:md|ts)$/.test(f) || /^jobs\/[^/]+\.md$/.test(f))),
    })),
  };
}

/**
 * What the log says a run came in on. `npm run agent` comes in over the API
 * and says so in a header, so the log can tell a person at a terminal from
 * another system holding a token. Anything else is "api".
 */
const CHANNELS = ["terminal"];

function channelOf(request: IncomingMessage): string {
  const said = request.headers["x-chloe-channel"];
  return typeof said === "string" && CHANNELS.includes(said) ? said : "api";
}

/**
 * Reads a message for an agent and checks it may be sent. Returns what sends it,
 * for the caller to start at once, or nothing when it has already answered with
 * a refusal.
 */
async function messageFor({ request, response, context, params, who }: At): Promise<(() => Promise<object | undefined>) | void> {
  const agent = context.agent(params.id);
  const { prompt, thread, model, files, timeZone, replaces } = await body(
    request,
    z.object({
      prompt: z.string().trim(),
      thread: z.string().optional(),
      model: z.string().optional(),
      timeZone: z.string().optional(),
      files: z.array(SentFile).max(FILES_AT_ONCE, `${FILES_AT_ONCE} files at most, with one message.`).default([]),
      replaces: z.number().int().optional(),
    }),
    Math.ceil(((FILES_AT_ONCE * LARGEST_SENT) / 3) * 4) + (1 << 20),
  );
  if (!prompt && !files.length) throw new BadRequest("Say something, or send a file.");
  // A token's threads are kept apart from the ones a person started, and
  // each member's from everybody else's, so two callers cannot land in each
  // other's conversation.
  const token = who?.kind === "token";
  const member = who?.kind === "member" ? who : undefined;
  if (member) {
    // Typed, a pick can change a job's model for everybody, and a /command runs a job.
    if (/^\/models?(?:@\w+)?(?:\s|$)/i.test(prompt)) {
      return json(response, { error: "Pick the model from the menu at the top of the chat." }, 403);
    }
    if (prompt.startsWith("/") && !/^\/clear(?:@\w+)?\s*$/i.test(prompt) && !may(member, agent.id, "run")) {
      return json(response, { error: `You have not been given run on ${agent.id}. Its owner can allow it.` }, 403);
    }
  }
  const under = chatThread(agent.id, thread, who, true);
  if (replaces !== undefined) {
    if (!db.prepare("select 1 from messages where thread = ? and id = ? and role = 'user'").get(under, replaces)) {
      throw new BadRequest("There is no message of yours with that id in this conversation.");
    }
    cut(under, replaces);
  }
  // What this turn keeps is what comes after, so the page can fork or edit it without reading it all again.
  const before = (db.prepare("select coalesce(max(id), 0) as id from messages").get() as { id: number }).id;
  // The same path as every channel's message, so a /command, or a reply
  // that is one, goes to that job here too. Who may call this is already
  // settled by the login or the token, so there is no allowFrom.
  // Somebody signed in with a thread is the page's own chat, which the api
  // channel's settings are not for.
  const channel = !token && thread ? "chat" : channelOf(request);
  return async () => {
    // A new conversation on the page is named while the agent answers, and
    // the answer waits a little for it, so the list has the name with it.
    const fresh = channel === "chat" && prompt && !prompt.startsWith("/") && !db.prepare("select 1 from messages where thread = ? limit 1").get(under);
    const naming = fresh ? nameThread(agent, under, prompt) : undefined;
    const handled = await receive(agent, {
      channel,
      chat: under,
      thread: under,
      from: token ? { id: who.token.id, name: who.token.name } : member ? { id: member.email, name: member.name } : { id: "account", name: settings.ownerName || "the account" },
      // The page's chat says who wrote, the way a channel's message does, so
      // the agent and whoever reads the run can see it.
      context: channel === "chat" ? (member ? { address: member.email, role: "member" } : { role: "owner" }) : undefined,
      timeZone,
      text: prompt,
      private: true,
      // A conversation with no pick of its own goes on what this person last picked, which is what the menu shows.
      model: (member ? undefined : model) ?? (channel === "chat" && !chosen(agent.id, `chat:${under}`) ? chosen(agent.id, personScope(who)!) : undefined),
      // The account is the owner. A member or a token never is.
      fromOwner: !token && !member,
      mayChangeAgent: !token && !member,
      // Kept in the agent's memory, and shown in the message that sent them.
      files: files.length ? async () => ({ attachments: files.map(({ name, mediaType, data }) => ({ mediaType: mediaType || "application/octet-stream", data, filename: name })) }) : undefined,
    }, { chatHistory: channel === "chat" ? undefined : agent.channels.find((one) => one.name === "api")?.chatHistory }, {
      // A file here shows inside the message, sent or replied, for whoever wrote it or asked.
      sendFile: under ? async (file) => ({ shows: await keepChatFile(agent, under, askerOf(who), file) }) : undefined,
      showSent: under ? (file) => keepChatFile(agent, under, askerOf(who), file) : undefined,
    });
    if (naming) await Promise.race([naming, new Promise((done) => setTimeout(done, 5000))]);
    const kept = db.prepare("select id, role from messages where thread = ? and id > ? order by id").all(under, before);
    return handled && { ...handled, kept };
  };
}

/** An answer on its way, or waiting for whoever sent the message to collect it. */
interface Answer {
  agent: string;
  /** Who sent the message, the only one who may collect it. */
  asker: string;
  /** What came back, once it has. */
  done?: object;
  /** When it came back, in milliseconds. */
  at?: number;
}

/**
 * Answers to messages sent with the start route. Only held in this process: what
 * was said and the run are in the database, so after a restart whoever is waiting
 * reads those instead, and all that is lost is the buttons under a reply.
 */
const answers = new Map<string, Answer>();

/** How long an answer waits to be collected, in milliseconds. */
const ANSWER_KEPT = 60 * 60_000;

function askerOf(who: Caller): string {
  return who?.kind === "token" ? `token:${who.token.id}` : who?.kind === "member" ? `member:${who.email}` : "owner";
}

const routes: Route[] = [
  {
    method: "GET",
    path: "/api",
    does: "This list: every route, what it does and who may call it.",
    open: true,
    member: "filtered",
    handle: async ({ request, response }) => {
      // A browser gets the page, which shows this list. Anything else gets it as JSON.
      if ((request.headers.accept ?? "").includes("text/html")) return void (await servePage(response, "/api"));
      json(response, routeList());
    },
  },

  // The ways in. Asking whether there is a password, signing in and signing
  // out are the whole of what is answered without a session, and each says as
  // little as it can.
  {
    method: "GET",
    path: "/api/account",
    does: "Whether this copy has a password yet, and whether signing in asks for a name too, so a page knows what to ask for.",
    open: true,
    handle: ({ response }) => json(response, { exists: hasPassword() }),
  },
  {
    method: "POST",
    path: "/api/login",
    does: "Sign in. Sets the cookie, and hands back the same value for anything that is not a browser. The email says who: somebody the owner invited, or the owner's name when they chose one.",
    takes: '{"email": "...", "password": "..."}',
    open: true,
    handle: async (at) => {
      const { password, email } = await body(at.request, z.object({ password: z.string(), email: z.string().trim().optional() }));
      if (email && person(email)) return wayIn(at, () => signInMember(email, password, from(at.request)), false);
      wayIn(at, () => signIn(password, from(at.request), email));
    },
  },
  {
    method: "POST",
    path: "/api/link",
    does: "Sign in with the code from a link that npx chloe link or the server's start printed. Each works once, within the hour.",
    takes: '{"code": "..."}',
    open: true,
    handle: async (at) => {
      const { code } = await body(at.request, z.object({ code: z.string() }));
      wayIn(at, () => signInWithLink(code, from(at.request)));
    },
  },
  {
    method: "POST",
    path: "/api/setup",
    does: "Set the first password, from a browser already signed in. Refused once one is set: change it with /api/account/change.",
    takes: '{"password": "..."}',
    handle: async ({ request, response }) => {
      const { password } = await body(request, z.object({ password: z.string() }));
      try {
        firstPassword(password);
        json(response, { ok: true });
      } catch (error) {
        json(response, { error: (error as Error).message }, 400);
      }
    },
  },
  {
    method: "GET",
    path: "/api/account/name",
    does: "The owner's name, which signing in asks for, or \"\" when there is none.",
    handle: ({ response }) => json(response, { name: ownName() }),
  },
  {
    method: "POST",
    path: "/api/account/change",
    does: "Change the owner's password, name or both, given the current password. A new password signs every other browser out; this one gets a new cookie.",
    takes: '{"current": "...", "password": "the new one", "name": "\"\" takes it away"}',
    handle: async ({ request, response }) => {
      const change = await body(request, z.object({ current: z.string(), password: z.string().optional(), name: z.string().optional() }));
      try {
        const token = changeAccount(change.current, { password: change.password, name: change.name });
        response.setHeader("set-cookie", setCookie(token, overHttps(request)));
        json(response, { ok: true });
      } catch (error) {
        throw new BadRequest((error as Error).message);
      }
    },
  },
  {
    method: "POST",
    path: "/api/logout",
    does: "End the session.",
    open: true,
    handle: ({ request, response }) => {
      response.setHeader("set-cookie", [...setCookie("", overHttps(request)), viewCookie("", overHttps(request))]);
      json(response, { ok: true });
    },
  },
  {
    method: "POST",
    path: "/api/people/view",
    does: "See the page as somebody invited sees it, for an hour: their rules, nothing that changes anything, and everything read recorded under their name.",
    takes: '{"email": "..."}',
    handle: async ({ request, response }) => {
      const { email } = await body(request, z.object({ email: z.string().trim() }));
      const found = person(email);
      if (!found) throw new NotFound("Nobody with that email was invited.");
      recordView(found.email, "started viewing");
      response.setHeader("set-cookie", viewCookie(found.email, overHttps(request)));
      json(response, { viewing: found.email });
    },
  },
  {
    method: "POST",
    path: "/api/people/view/stop",
    does: "Stop viewing as somebody, and be the owner again. Open, because it only takes a cookie away, and viewing as somebody reaches nothing of the owner's.",
    open: true,
    handle: ({ request, response }) => {
      response.setHeader("set-cookie", viewCookie("", overHttps(request)));
      json(response, { ok: true });
    },
  },
  {
    method: "GET",
    path: "/api/check",
    does: "204 when the account is signed in, 401 when not. For a proxy deciding whether to let a visitor through to a site of its own.",
    handle: ({ response }) => {
      response.writeHead(204).end();
    },
  },
  {
    method: "GET",
    path: "/api/me",
    does: "Who is signed in: the owner, or somebody invited, with their email, their name and what they were given on each agent.",
    member: "filtered",
    handle: ({ response, who }) =>
      json(
        response,
        who?.kind === "member"
          ? {
              owner: false,
              email: who.email,
              name: who.name,
              given: who.given,
              viewed: lastViewed(who.email),
              ...(who.viewing && { viewing: true }),
              ...(settings.defaultAgent && { defaultAgent: settings.defaultAgent }),
            }
          : { owner: true, name: settings.ownerName, ...(settings.defaultAgent && { defaultAgent: settings.defaultAgent }) },
      ),
  },

  // The people the owner invites (people.ts). Inviting, changing and removing
  // are the owner's; an invitation is read and taken by whoever holds its code.
  {
    method: "GET",
    path: "/api/people",
    does: "Everybody invited to an agent, with what each may do there, and the invitations nobody has used yet.",
    handle: ({ response }) => json(response, people()),
  },
  {
    method: "POST",
    path: "/api/people",
    does: `Invite somebody to one agent. Hands back the code of a link to send them, once: nothing is sent from here. What they may do is any of ${SWITCHES.join(", ")}.`,
    takes: '{"email": "...", "name": "optional", "agent": "...", "given": ["chat"]}',
    handle: async ({ request, response, context }) => {
      const asked = await body(
        request,
        z.object({ email: z.string(), name: z.string().default(""), agent: z.string(), given: z.array(z.string()).default(["chat"]) }),
      );
      context.agent(asked.agent);
      try {
        const code = invite(asked.email, asked.name, asked.agent, asked.given);
        json(response, { code, path: `/invitation/${code}` });
      } catch (error) {
        json(response, { error: (error as Error).message }, 400);
      }
    },
  },
  {
    method: "POST",
    path: "/api/people/change",
    does: "Change what somebody may do on one agent, whether they are in or still invited.",
    takes: '{"email": "...", "agent": "...", "given": ["chat", "read"]}',
    handle: async ({ request, response }) => {
      const { email, agent, given } = await body(request, z.object({ email: z.string(), agent: z.string(), given: z.array(z.string()) }));
      change(email, agent, given);
      json(response, people());
    },
  },
  {
    method: "POST",
    path: "/api/people/remove",
    does: "Take somebody off one agent, at once. Off their last one, they are removed and signed out. An open invitation to it stops working.",
    takes: '{"email": "...", "agent": "..."}',
    handle: async ({ request, response }) => {
      const { email, agent } = await body(request, z.object({ email: z.string(), agent: z.string() }));
      remove(email, agent);
      json(response, people());
    },
  },
  {
    method: "POST",
    path: "/api/people/password",
    does: "A link for somebody already in to choose a new password, for when they have forgotten theirs. Hands back its code once: nothing is sent from here. It works once, for a day.",
    takes: '{"email": "..."}',
    handle: async ({ request, response }) => {
      const { email } = await body(request, z.object({ email: z.string() }));
      try {
        const code = passwordLink(email);
        json(response, { code, path: `/password/${code}` });
      } catch (error) {
        json(response, { error: (error as Error).message }, 400);
      }
    },
  },
  {
    method: "GET",
    path: "/api/password/forgotten",
    does: "Whether somebody invited who has forgotten their password can have a link mailed to them from the sign-in page.",
    open: true,
    handle: ({ response }) => json(response, { mails: canMailPasswordLinks() }),
  },
  {
    method: "POST",
    path: "/api/password/forgotten",
    does: "Mail a password link to somebody invited who has forgotten theirs. The same answer whether or not the address is somebody's, and at most one link every ten minutes for each. Each ask counts towards the lockout.",
    takes: '{"email": "..."}',
    open: true,
    handle: async ({ request, response }) => {
      const { email } = await body(request, z.object({ email: z.string() }));
      try {
        askedForPasswordLink(from(request));
      } catch (error) {
        return json(response, { error: (error as Error).message }, 429);
      }
      if (!canMailPasswordLinks()) return json(response, { error: "This copy cannot send mail. Ask whoever invited you for a password link." }, 400);
      const found = person(email);
      // Sent without waiting, so how long the answer takes says nothing about whether the address is somebody's.
      if (found && !passwordLinkJustMade(found.email)) void mailPasswordLink(found.email, found.name);
      json(response, { ok: true });
    },
  },
  {
    method: "GET",
    path: "/api/passwords/:code",
    does: "Whose a password link is, so its page can say so. A 404 once it is used or out of date.",
    open: true,
    handle: ({ response, params }) => {
      const found = passwordLinkFor(params.code);
      if (!found) return json(response, { error: "That link is used, out of date, or was never made." }, 404);
      json(response, found);
    },
  },
  {
    method: "POST",
    path: "/api/passwords/:code",
    does: "Take a password link: set the new password, and sign in with it.",
    takes: '{"password": "..."}',
    open: true,
    handle: async (at) => {
      const { password } = await body(at.request, z.object({ password: z.string() }));
      wayIn(at, () => memberSession(newPassword(at.params.code, password)), false);
    },
  },
  {
    method: "GET",
    path: "/api/invitations/:code",
    does: "What an invitation is for, so its page can say so: the address, the agent, what it gives, and whether that address already has a password here. A 404 once it is used or out of date.",
    open: true,
    handle: ({ response, params, context }) => {
      const found = invitation(params.code);
      if (!found) return json(response, { error: "That invitation is used, out of date, or was never made." }, 404);
      json(response, { ...found, agentName: context.agents().get(found.agent)?.name ?? found.agent });
    },
  },
  {
    method: "POST",
    path: "/api/invitations/:code/accept",
    does: "Take an invitation and sign in. Somebody new chooses their password here; somebody already invited to another agent gives the one they have.",
    takes: '{"password": "...", "name": "optional"}',
    open: true,
    handle: async (at) => {
      const { password, name } = await body(at.request, z.object({ password: z.string(), name: z.string().default("") }));
      wayIn(at, () => memberSession(accept(at.params.code, password, name)), false);
    },
  },
  // Reading. A token may do all of this.
  {
    method: "GET",
    path: "/api/agents",
    does: "Every agent that is loaded, with its configuration.",
    token: true,
    member: "filtered",
    handle: ({ response, context, who }) =>
      json(response, [...context.agents().values()].filter((one) => sees(who, one.id)).map((one) => summaryFor(one, who))),
  },
  {
    method: "POST",
    path: "/api/agents",
    does: "Make an agent: its files and its line in chloe.config.ts. No model is asked. Answers once it is listed.",
    takes: '{"id": "inbox", "name": "Inbox", "model": "optional, this copy\'s default model when not given"}',
    handle: async ({ request, response, context }) => {
      const given = await body(request, z.object({ id: z.string().trim(), name: z.string().optional(), model: z.string().optional() }));
      try {
        await makeAgent(given, [...context.agents().keys()]);
      } catch (error) {
        if (error instanceof NotFound || error instanceof BadRequest) throw error;
        throw new BadRequest((error as Error).message);
      }
      json(response, { id: given.id });
    },
  },
  {
    method: "POST",
    path: "/api/agents/:id/delete",
    does: "Remove an agent from chloe.config.ts and delete its agents/<id>/ folder.",
    handle: async ({ response, context, params }) => {
      context.agent(params.id);
      try {
        await deleteAgent(params.id);
        context.agents().delete(params.id);
      } catch (error) {
        if (error instanceof NotFound || error instanceof BadRequest) throw error;
        throw new BadRequest((error as Error).message);
      }
      json(response, { deleted: params.id });
    },
  },
  {
    method: "GET",
    path: "/api/agents/:id",
    does: "One agent's configuration: its model, tools, skills, channels and jobs.",
    token: true,
    member: "filtered",
    handle: ({ response, context, params, who }) => {
      if (!sees(who, params.id)) throw new NotFound(`There is no agent called ${JSON.stringify(params.id)}.`);
      json(response, summaryFor(context.agent(params.id), who));
    },
  },
  {
    method: "GET",
    path: "/api/agents/:id/purpose",
    does: "What it is told to do, as the model is given it, and which file it is in when it is in one.",
    token: true,
    handle: ({ response, context, params }) => {
      const agent = context.agent(params.id);
      return json(response, { text: agent.purpose, path: agent.purposeFile });
    },
  },
  {
    method: "GET",
    path: "/api/agents/:id/prompt",
    does: `Everything it is told before a conversation starts, as a reply to its owner on the dashboard begins: what the runtime adds, each section saying who it is from, with ${PURPOSE_HERE} where its purpose goes (GET /api/agents/:id/purpose is that). Takes ?timeZone=, the owner's, so the date is the one their replies are told.`,
    token: true,
    handle: async ({ response, context, params, url }) => {
      const { text, parts } = await ownerPromptParts(context.agent(params.id), PURPOSE_HERE, url.searchParams.get("timeZone") ?? undefined);
      json(response, { text, purpose: PURPOSE_HERE, parts });
    },
  },
  {
    method: "GET",
    path: "/api/agents/:id/routines/file",
    does: "Read a routine's structured fields and prompt/code source for editing.",
    handle: async ({ response, context, params, url }) => {
      const agent = context.agent(params.id);
      const routineId = url.searchParams.get("routine") ?? "";
      const job = agent.jobs.find((one) => one.id === routineId);
      if (!job) throw new NotFound(`No routine named "${routineId}".`);
      try {
        json(response, await readRoutineFile(params.id, job));
      } catch (error) {
        if (error instanceof NotFound || error instanceof BadRequest) throw error;
        throw new BadRequest((error as Error).message);
      }
    },
  },
  {
    method: "POST",
    path: "/api/agents/:id/routines",
    does: "Create a new prompt or code routine in this agent's routines/ folder and return the updated agent summary.",
    takes: '{"id": "morning-brief", "kind": "prompt", "description": "...", "cron": "0 8 * * *", "timezone": "America/New_York", "prompt": "..."}',
    handle: async ({ request, response, context, params }) => {
      const agent = context.agent(params.id);
      const input = await body(
        request,
        z.object({
          id: z.string().trim().min(1),
          kind: z.enum(["prompt", "code"]).optional(),
          description: z.string().optional(),
          cron: z.string().optional(),
          timezone: z.string().optional(),
          model: z.string().optional(),
          effort: z.string().optional(),
          prompt: z.string().optional(),
          code: z.string().optional(),
        }),
      );
      try {
        const created = await createRoutine(params.id, input);
        if (created.kind === "prompt") {
          const job = await fromMarkdown(agent.id, agent.folder, created.path);
          agent.jobs = [...agent.jobs.filter((one) => one.id !== job.id), job];
        } else {
          agent.jobs = [
            ...agent.jobs.filter((one) => one.id !== created.id),
            {
              agent: agent.id,
              id: created.id,
              description: input.description?.trim() || `Run ${created.id}`,
              cron: input.cron?.trim() || undefined,
              timezone: input.timezone?.trim() || "UTC",
              prompt: "",
              run: async () => "Reloading…",
              files: [created.path],
            },
          ];
        }
        json(response, { path: created.path, agent: summary(agent) });
      } catch (error) {
        if (error instanceof NotFound || error instanceof BadRequest) throw error;
        throw new BadRequest((error as Error).message);
      }
    },
  },
  {
    method: "POST",
    path: "/api/agents/:id/routines/update",
    does: "Update an existing prompt, code, or workflow routine and return the updated agent summary.",
    takes: '{"routine": "morning-brief", "id": "morning-brief", "description": "...", "cron": "0 8 * * *", "prompt": "..."}',
    handle: async ({ request, response, context, params }) => {
      const agent = context.agent(params.id);
      const input = await body(
        request,
        z.object({
          routine: z.string().trim().min(1),
          id: z.string().optional(),
          description: z.string().optional(),
          cron: z.string().optional(),
          timezone: z.string().optional(),
          model: z.string().optional(),
          effort: z.string().optional(),
          prompt: z.string().optional(),
          code: z.string().optional(),
        }),
      );
      const existing = agent.jobs.find((one) => one.id === input.routine);
      if (!existing) throw new NotFound(`No routine named "${input.routine}".`);
      try {
        const updated = await updateRoutine(params.id, existing, input);
        if (updated.kind === "prompt") {
          const job = await fromMarkdown(agent.id, agent.folder, updated.path);
          agent.jobs = agent.jobs.map((one) => (one.id === existing.id ? job : one));
        } else {
          agent.jobs = agent.jobs.map((one) =>
            one.id === existing.id
              ? {
                  ...one,
                  id: updated.id,
                  description: input.description !== undefined ? input.description.trim() : one.description,
                  cron: input.cron !== undefined ? (input.cron.trim() || undefined) : one.cron,
                  timezone: input.timezone?.trim() || one.timezone,
                  files: updated.kind === "code" ? [updated.path] : one.files,
                }
              : one,
          );
        }
        json(response, { path: updated.path, agent: summary(agent) });
      } catch (error) {
        if (error instanceof NotFound || error instanceof BadRequest) throw error;
        throw new BadRequest((error as Error).message);
      }
    },
  },
  {
    method: "POST",
    path: "/api/agents/:id/routines/delete",
    does: "Delete an agent-owned routine file and return the updated agent summary.",
    takes: '{"path": "routines/morning-brief.md"}',
    handle: async ({ request, response, context, params }) => {
      const agent = context.agent(params.id);
      const { path } = await body(request, z.object({ path: z.string().trim().min(1) }));
      try {
        const removed = await deleteRoutine(params.id, path);
        agent.jobs = agent.jobs.filter((one) => !one.files.includes(removed.deleted));
        json(response, { deleted: removed.deleted, agent: summary(agent) });
      } catch (error) {
        if (error instanceof NotFound || error instanceof BadRequest) throw error;
        throw new BadRequest((error as Error).message);
      }
    },
  },
  {
    method: "GET",
    path: "/api/agents/:id/skills",
    does: "Its skills, each with what it says. A skill is words it reaches for when it needs them.",
    token: true,
    handle: async ({ response, context, params }) => {
      const agent = context.agent(params.id);
      if (agent.folder) {
        try {
          agent.skills = await allSkillsFor(agent.folder);
        } catch {
          // Keep previously loaded skills if a file is mid-edit.
        }
      }
      json(
        response,
        agent.skills.map((one) => ({
          name: one.name,
          description: one.description,
          body: one.body,
          path: one.file,
          ...(one.source ? { shared: true } : {}),
        })),
      );
    },
  },
  {
    method: "POST",
    path: "/api/agents/:id/skills",
    does: "Create a new skill in this agent's skills/ folder and return the updated skills list.",
    takes: '{"name": "weekly-review", "description": "How to run the weekly review", "body": "..."}',
    handle: async ({ request, response, context, params }) => {
      const agent = context.agent(params.id);
      const input = await body(
        request,
        z.object({
          name: z.string().trim().min(1),
          description: z.string().optional(),
          body: z.string().optional(),
        }),
      );
      try {
        const created = await createSkill(params.id, input);
        agent.skills = await allSkillsFor(agent.folder);
        json(response, {
          path: created.path,
          skills: agent.skills.map((one) => ({
            name: one.name,
            description: one.description,
            body: one.body,
            path: one.file,
            ...(one.source ? { shared: true } : {}),
          })),
        });
      } catch (error) {
        if (error instanceof NotFound || error instanceof BadRequest) throw error;
        throw new BadRequest((error as Error).message);
      }
    },
  },
  {
    method: "POST",
    path: "/api/agents/:id/skills/delete",
    does: "Delete an agent-owned skill from this agent's skills/ folder and return the updated skills list.",
    takes: '{"path": "skills/weekly-review/SKILL.md"}',
    handle: async ({ request, response, context, params }) => {
      const agent = context.agent(params.id);
      const { path } = await body(request, z.object({ path: z.string().trim().min(1) }));
      try {
        const removed = await deleteSkill(params.id, path);
        agent.skills = await allSkillsFor(agent.folder);
        json(response, {
          deleted: removed.deleted,
          skills: agent.skills.map((one) => ({
            name: one.name,
            description: one.description,
            body: one.body,
            path: one.file,
            ...(one.source ? { shared: true } : {}),
          })),
        });
      } catch (error) {
        if (error instanceof NotFound || error instanceof BadRequest) throw error;
        throw new BadRequest((error as Error).message);
      }
    },
  },
  {
    method: "GET",
    path: "/api/agents/:id/tools",
    does: "What it can do: every tool it is bound, with what the model is told each one is for, what it takes, and where it comes from.",
    token: true,
    handle: async ({ response, context, params }) => json(response, await toolsOf(context.agent(params.id))),
  },
  {
    method: "GET",
    path: "/api/agents/:id/abilities",
    does: "Every ability, whether it is on for this agent, what it does and the tools it adds.",
    token: true,
    handle: async ({ response, context, params }) => json(response, await abilitiesOf(context.agent(params.id))),
  },
  {
    method: "POST",
    path: "/api/agents/:id/abilities",
    does: "Switch one of its abilities on or off, in its agent.ts. Hands back every ability and tool as the agent now loads.",
    takes: '{"name": "memory", "on": true} or {"name": "email", "set": {"days": 3, "reply": true}}, a field set to null takes it out',
    handle: async ({ request, response, context, params }) => {
      const agent = context.agent(params.id);
      const change = await body(request, z.object({ name: z.string(), on: z.boolean().optional(), set: z.record(z.string(), z.unknown()).optional() }));
      try {
        // From the agent as it now loads: the server's own reload comes a moment later.
        const now = await changeAbility(agent, change.name, change);
        json(response, { abilities: await abilitiesOf(now), tools: await toolsOf(now) });
      } catch (error) {
        if (error instanceof NotFound || error instanceof BadRequest) throw error;
        throw new BadRequest((error as Error).message);
      }
    },
  },
  {
    method: "POST",
    path: "/api/agents/:id/meta",
    does: "Change the name, identity, effort, or stopWhen step count in its agent.ts. Hands back the agent as it now loads.",
    takes: '{"name": "Chloe", "identity": "Personal AI Assistant", "effort": "medium", "stopSteps": 20}',
    handle: async ({ request, response, context, params }) => {
      const agent = context.agent(params.id);
      const change = await body(
        request,
        z.object({
          name: z.string().optional(),
          identity: z.string().optional(),
          effort: z.string().optional(),
          stopSteps: z.number().int().positive().nullable().optional(),
        }),
      );
      try {
        json(response, summary(await changeAgentMeta(agent, change)));
      } catch (error) {
        if (error instanceof NotFound || error instanceof BadRequest) throw error;
        throw new BadRequest((error as Error).message);
      }
    },
  },
  {
    method: "POST",
    path: "/api/agents/:id/own-model",
    does: "Change the model in its agent.ts, and whether it is on Auto or Best available. Hands back the agent as it now loads.",
    takes: '{"model": "anthropic/claude-opus-5-5"}, {"auto": true}, {"best": true}, or combinations of one model and one of the two',
    handle: async ({ request, response, context, params }) => {
      const agent = context.agent(params.id);
      const change = await body(request, z.object({ model: z.string().trim().min(1).optional(), auto: z.boolean().optional(), best: z.boolean().optional() }));
      const model = change.model ?? agent.model;
      if (change.model && change.model !== agent.model && !models(agent).some((one) => one.model === change.model)) {
        throw new BadRequest(`${change.model} is not on offer here. GET /api/models lists what is.`);
      }
      if (change.best && change.auto) throw new BadRequest("An agent is on Best available or on Auto, not both. Pick one.");
      if (change.auto && !quickFor(model)) throw new BadRequest(`${model} has no quick model to hand a message to. Set model.quickModel in the config.`);
      try {
        json(response, summary(await changeModel(agent, change)));
      } catch (error) {
        if (error instanceof NotFound || error instanceof BadRequest) throw error;
        throw new BadRequest((error as Error).message);
      }
    },
  },
  {
    method: "POST",
    path: "/api/agents/:id/tools",
    does: "Switch one tool off or on, in the without list of its agent.ts. Hands back every ability and tool as the agent now loads.",
    takes: '{"name": "memoryEditFile", "on": false}',
    handle: async ({ request, response, context, params }) => {
      const agent = context.agent(params.id);
      const { name, on } = await body(request, z.object({ name: z.string(), on: z.boolean() }));
      try {
        const now = await changeTool(agent, name, on);
        json(response, { abilities: await abilitiesOf(now), tools: await toolsOf(now) });
      } catch (error) {
        if (error instanceof NotFound || error instanceof BadRequest) throw error;
        throw new BadRequest((error as Error).message);
      }
    },
  },
  {
    method: "GET",
    path: "/api/agents/:id/channels",
    does: "The ways in it binds, and which setting carries each one's credentials. Never the credentials.",
    token: true,
    handle: async ({ response, context, params }) => json(response, await channelsOf(context.agent(params.id))),
  },
  {
    method: "POST",
    path: "/api/agents/:id/channels",
    does: "Switch one of the channels chloe ships on or off, fill in its options, or give it its tokens, in the agent's agent.ts and settings. Hands back every channel as the agent now loads.",
    takes: '{"name": "telegram", "on": true, "set": {"allowFrom": [123456789]}, "secrets": {"telegram": "the bot token"}}',
    handle: async ({ request, response, context, params }) => {
      const agent = context.agent(params.id);
      const change = await body(
        request,
        z.object({ name: z.string(), on: z.boolean().optional(), set: z.record(z.string(), z.unknown()).optional(), secrets: z.record(z.string(), z.string()).optional() }),
      );
      try {
        json(response, await channelsOf(await changeChannel(agent, change.name, change)));
      } catch (error) {
        if (error instanceof NotFound || error instanceof BadRequest) throw error;
        throw new BadRequest((error as Error).message);
      }
    },
  },
  {
    method: "GET",
    path: "/api/agents/:id/connections",
    does: "What it can reach that is not on this box, and whether each is set up. Never the credentials.",
    token: true,
    member: "chat",
    handle: async ({ response, context, params, who }) =>
      json(response, await asPerson(who?.kind === "member" ? who.email : undefined, () => connectionsOf(context.agent(params.id)))),
  },
  {
    method: "POST",
    path: "/api/agents/:id/connections",
    does: "Add or update an MCP server connection in the agent's agent.ts (secrets go into .env). Hands back connections and tools as the agent now loads.",
    takes: '{"name": "granola", "url": "https://mcp.granola.ai/mcp", "oauth": true}',
    handle: async ({ request, response, context, params }) => {
      const agent = context.agent(params.id);
      const spec = await body(
        request,
        z.object({
          name: z.string().trim().min(1),
          url: z.string().trim().min(1),
          does: z.string().optional(),
          oauth: z.boolean().optional(),
          auth: z.enum(["shared", "per-user"]).optional(),
          token: z.string().optional(),
          clearToken: z.boolean().optional(),
          headers: z.record(z.string(), z.string()).optional(),
          tools: z.array(z.string()).optional(),
          replace: z.boolean().optional(),
        }),
      );
      try {
        const now = await saveMcpConnection(agent, spec);
        json(response, { connections: await connectionsOf(now), tools: await toolsOf(now) });
      } catch (error) {
        if (error instanceof NotFound || error instanceof BadRequest) throw error;
        throw new BadRequest((error as Error).message);
      }
    },
  },
  {
    method: "POST",
    path: "/api/agents/:id/connections/:name/remove",
    does: "Remove an MCP server connection from the agent's agent.ts and clean up its .env secrets. Hands back connections and tools as the agent now loads.",
    handle: async ({ response, context, params }) => {
      const agent = context.agent(params.id);
      try {
        const now = await removeMcpConnection(agent, params.name);
        json(response, { connections: await connectionsOf(now), tools: await toolsOf(now) });
      } catch (error) {
        if (error instanceof NotFound || error instanceof BadRequest) throw error;
        throw new BadRequest((error as Error).message);
      }
    },
  },
  // A person at the page signing in, the same three functions a chat uses, so
  // there is one sign-in and two places to start it.
  {
    method: "POST",
    path: "/api/agents/:id/connections/:name/sign-in",
    does: "Start the sign-in of one of its connections, and hand back what to tell the person and the link to open.",
    member: "chat",
    handle: async ({ response, context, params, who }) =>
      json(response, await asPerson(who?.kind === "member" ? who.email : undefined, () => signInOf(context.agent(params.id), params.name).start())),
  },
  {
    method: "POST",
    path: "/api/agents/:id/connections/:name/finish",
    does: "Finish that sign-in with what the person got back: the code, or the address the browser landed on.",
    takes: '{"answer": "4/0A..."}',
    member: "chat",
    handle: async ({ request, response, context, params, who }) => {
      const { answer } = await body(request, z.object({ answer: z.string().trim().min(1) }));
      const agent = context.agent(params.id);
      const said = await asPerson(who?.kind === "member" ? who.email : undefined, () => signInOf(agent, params.name).finish(answer));
      // Reload MCP tool connections so newly authorized tools become available right away.
      if (agent.connections?.some((one) => one.name === params.name)) {
        await reloadAgent(agent).catch(() => undefined);
      }
      json(response, { said });
    },
  },
  {
    method: "GET",
    path: "/api/models",
    does: "The models somebody may pick, each with the route it goes by on this box, and short on those model.models names. ?agent= adds what that agent and its jobs name. Somebody invited gets only the short ones.",
    token: true,
    member: "filtered",
    handle: ({ response, context, url, who }) => {
      const name = url.searchParams.get("agent");
      if (name && !sees(who, name)) throw new NotFound(`There is no agent called ${JSON.stringify(name)}.`);
      const offered = models(name ? context.agent(name) : undefined);
      json(response, who?.kind === "member" ? offered.filter((one) => one.short) : offered);
    },
  },
  {
    method: "GET",
    path: "/api/agents/:id/log",
    does: "That agent's runs, newest first. Takes ?limit=, at most 200. Somebody invited gets only their own.",
    token: true,
    member: "read",
    handle: ({ response, context, params, url, who }) => {
      context.agent(params.id);
      const limit = Math.min(Number(url.searchParams.get("limit") ?? 50), 200);
      const member = memberOf(who);
      json(
        response,
        db
          .prepare(`select ${RUN_COLUMNS} from runs where agent = ? and ${member ? `${OWNED_BY} = ?` : `${NOT_INVITED} and ? is null`} order by started desc limit ?`)
          .all(params.id, member, limit),
      );
    },
  },
  {
    method: "GET",
    path: "/api/agents/:id/files",
    does: "That agent's own folder as a tree: its purpose, skills, scripts and jobs.",
    token: true,
    handle: async ({ response, context, params }) => {
      context.agent(params.id);
      json(response, await tree(params.id));
    },
  },
  {
    method: "GET",
    path: "/api/agents/:id/file",
    does: "One file in that folder. Takes ?path=, and a folder answers with what is in it.",
    token: true,
    handle: async ({ response, context, params, url }) => {
      context.agent(params.id);
      const path = url.searchParams.get("path");
      if (!path) return json(response, { error: "No path." }, 400);
      const found = await open(params.id, path);
      if (!found) throw new NotFound(`${params.id} has no ${path}.`);
      json(response, found);
    },
  },
  {
    method: "GET",
    path: "/api/agents/:id/threads",
    does: "That agent's conversations, newest first, however they were started: the 50 latest, and every pinned or grouped one however old. Those of somebody invited are theirs alone. Somebody invited gets only their own.",
    token: true,
    member: "chat",
    handle: ({ response, context, params, who }) => {
      context.agent(params.id);
      const member = memberOf(who);
      const under = `${params.id}/`;
      // A pinned or grouped one is kept whatever its age, so it never drops out of its section.
      const rows = db
        .prepare(
          `select * from (
             select m.thread, count(*) as messages, max(m.at) as last, t.label, t.archived, t.pinned, t.group_id as "group", t.place, t.shared, t.owner
             from messages m left join threads t on t.thread = m.thread
             where substr(m.thread, 1, ?) = ? and (case when ? is null then t.owner is null or t.owner not in (select email from people) else t.owner = ? end) group by m.thread
             order by (t.pinned is null and t.group_id is null), last desc limit 50
           ) order by last desc`,
        )
        .all(under.length, under, member, member) as { owner: string | null }[];
      // Every one a member sees is theirs, so whose it is would only be their own email.
      json(response, member ? rows.map(({ owner, ...rest }) => rest) : rows);
    },
  },
  {
    method: "GET",
    path: "/api/agents/:id/commands",
    does: "What a chat with that agent understands as a command: one per job, then /models, /compact and /clear. The same list Telegram is given.",
    token: true,
    handle: ({ response, context, params }) => json(response, commands(context.agent(params.id))),
  },
  {
    method: "GET",
    path: "/api/runs",
    does: "Every agent's runs, newest first. Takes ?agent= and ?limit=. Somebody invited gets only their own.",
    token: true,
    member: "filtered",
    handle: ({ response, url, who }) => {
      const agent = url.searchParams.get("agent");
      const limit = Math.min(Number(url.searchParams.get("limit") ?? 50), 200);
      const only = readable(who);
      if (only) {
        const agents = agent ? only.filter((one) => one === agent) : only;
        if (!agents.length) return json(response, []);
        return json(
          response,
          db
            .prepare(`select ${RUN_COLUMNS} from runs where agent in (${agents.map(() => "?").join(", ")}) and ${OWNED_BY} = ? order by started desc limit ?`)
            .all(...agents, memberOf(who), limit),
        );
      }
      const here = agent
        ? db.prepare(`select ${RUN_COLUMNS} from runs where agent = ? and ${NOT_INVITED} order by started desc limit ?`).all(agent, limit)
        : db.prepare(`select ${RUN_COLUMNS} from runs where ${NOT_INVITED} order by started desc limit ?`).all(limit);
      json(response, here);
    },
  },
  {
    method: "GET",
    path: "/api/runs/:id",
    does: 'One run in full, with every step it took and the commits it made, and whether it can carry on: "cut off" when the service stopped it, "out of steps" when it ran out, false otherwise.',
    token: true,
    member: "filtered",
    handle: ({ response, params, who }) => {
      const row = db.prepare("select * from runs where id = ?").get(params.id) as
        | { agent: string; owner: string | null; trace: string; commits: string | null }
        | undefined;
      if (!row || !may(who, row.agent, "read")) throw new NotFound("No run with that id.");
      const member = memberOf(who);
      if (member) {
        // Their own turn, as they said it and as it was answered. The prompt,
        // the context and the steps carry the agent's purpose and what its
        // tools read, which are the owner's.
        if (row.owner?.slice(row.owner.indexOf(":") + 1).toLowerCase() !== member) throw new NotFound("No run with that id.");
        const { prompt, context, trace, state, args, input, parked, owner, ...rest } = row as Record<string, unknown>;
        return json(response, { ...rest, trace: [], commits: [], carryOn: false });
      }
      if (someonesRun(params.id)) throw new NotFound("No run with that id.");
      json(response, { ...row, trace: JSON.parse(row.trace), commits: row.commits ? JSON.parse(row.commits) : [], carryOn: canCarryOn(params.id) });
    },
  },
  {
    method: "GET",
    path: "/api/threads/:thread",
    does: "What was said in one conversation, each message with the id that forking or editing it takes, and summary: true on one /compact wrote. To the owner, a reply also carries the run that wrote it and did: how many of its tool calls read, changed, ran or did something else, and how many failed.",
    token: true,
    member: "filtered",
    handle: ({ response, params, who }) => {
      const thread = threadFor(who, decodeURIComponent(params.thread));
      if (!may(who, thread.split("/")[0], "chat")) throw new NotFound("No such conversation.");
      // Read here, not through recall(): that is what a model is shown, and it carries no time.
      const rows = db
        .prepare("select id, role, content, at, summary, run from messages where thread = ? order by id desc limit 100")
        .all(thread) as { id: number; role: string; content: string; at: string; summary: number; run: string | null }[];
      const ordered = rows.reverse();
      // A member is not shown the steps (see /api/runs/:id), so not what they came to either.
      const isMember = Boolean(memberOf(who));
      const did = isMember ? new Map<string, Did>() : stepsOf(ordered.flatMap((one) => (one.run ? [one.run] : [])));
      const seenRuns = new Set(ordered.flatMap((one) => (one.run ? [one.run] : [])));
      const oldestAt = ordered[0]?.at ?? "";
      const failures = (
        db
          .prepare("select id, error, started, finished from runs where thread = ? and error is not null order by coalesce(finished, started) asc")
          .all(thread) as { id: string; error: string; started: string; finished: string | null }[]
      ).filter((one) => !seenRuns.has(one.id) && (!oldestAt || (one.finished ?? one.started) >= oldestAt));

      const items: {
        id?: number;
        role: string;
        content: string;
        at: string;
        summary?: boolean;
        run?: string;
        did?: Did;
        failed?: boolean;
        _seq: number;
      }[] = [
        ...ordered.map(({ summary, run, ...one }, idx) => ({
          ...one,
          ...(summary && { summary: true }),
          ...(run && did.has(run) && { run, did: did.get(run) }),
          _seq: idx,
        })),
        ...failures.map((one, idx) => ({
          role: "assistant",
          content: one.error,
          at: one.finished ?? one.started,
          failed: true,
          ...(!isMember && { run: one.id }),
          _seq: ordered.length + idx,
        })),
      ];
      items.sort((a, b) => a.at.localeCompare(b.at) || a._seq - b._seq);

      json(
        response,
        items.map(({ _seq: _, ...item }) => item),
      );
    },
  },
  {
    method: "GET",
    path: "/api/shared/:thread",
    does: "A conversation its owner shared, to read and not to write: its agent, its name, who shared it, and what was said, as GET /api/threads/:thread gives somebody invited. Anybody signed in here may have it, whatever they were given. A 404 means it is not shared, or no longer.",
    member: "filtered",
    handle: ({ response, params }) => {
      const thread = decodeURIComponent(params.thread);
      const row = db.prepare("select label, owner from threads where thread = ? and shared is not null").get(thread) as { label: string | null; owner: string | null } | undefined;
      if (!row) throw new NotFound("No such conversation, or it is not shared.");
      const rows = db
        .prepare("select id, role, content, at, summary from messages where thread = ? order by id desc limit 100")
        .all(thread) as { id: number; role: string; content: string; at: string; summary: number }[];
      // An owner that is nobody invited is somebody an email conversation is with, and the conversation is the owner's.
      const person = row.owner ? (db.prepare("select name from people where email = ?").get(row.owner) as { name: string } | undefined) : undefined;
      json(response, {
        thread,
        agent: thread.split("/")[0],
        label: row.label,
        by: person ? person.name || row.owner : settings.ownerName,
        said: rows.reverse().map(({ summary, ...one }) => ({ ...one, ...(summary && { summary: true }) })),
      });
    },
  },
  {
    method: "GET",
    path: "/api/parked",
    does: "Every job waiting on an answer. A question nobody answers is a job that never finishes.",
    token: true,
    member: "filtered",
    handle: ({ response, who }) => {
      json(response, parkedRuns().filter((one) => may(who, one.agent, "read") && (memberOf(who) !== null || !someonesRun(one.id))));
    },
  },
  {
    method: "GET",
    path: "/api/health",
    does: "Which agents are loaded and which jobs are running right now.",
    token: true,
    member: "filtered",
    handle: ({ response, context, who }) => {
      json(response, {
        ok: true,
        agents: [...context.agents().keys()].filter((one) => sees(who, one)),
        running: context.clock.running().filter((one) => may(who, one.split("/")[0], "read")),
      });
    },
  },

  // Doing. A token may do these, and only to an agent that binds an api channel.
  {
    method: "POST",
    path: "/api/agents/:id/chat",
    does: "One turn with the agent. Send the same thread again and it remembers what was said. Up to 4 files of 10 MB, of any kind, kept in the agent's memory: a picture or a PDF the model sees, a text file it reads, anything else it is told is there.",
    takes: '{"prompt": "...", "thread": "a name of your own, optional", "model": "optional", "timeZone": "optional, like Europe/Madrid, so it says the writer\'s date", "files": [{"name": "...", "mediaType": "application/pdf", "data": "base64"}], "replaces": "optional, the id of a message you wrote in this thread: it and everything after it are taken back first, as an edit"}',
    token: true,
    needsApiChannel: true,
    member: "chat",
    handle: async (at) => {
      const send = await messageFor(at);
      if (send) json(at.response, await send());
    },
  },
  {
    method: "POST",
    path: "/api/agents/:id/chat/start",
    does: "The same turn, without keeping the request open while it runs, so no proxy can cut it off: answers at once with the id to collect the answer by. It carries on if the caller goes away.",
    takes: '{"prompt": "...", "thread": "a name of your own, optional", "model": "optional", "timeZone": "optional, like Europe/Madrid, so it says the writer\'s date", "files": [{"name": "...", "mediaType": "application/pdf", "data": "base64"}], "replaces": "optional, the id of a message you wrote in this thread: it and everything after it are taken back first, as an edit"}',
    token: true,
    needsApiChannel: true,
    member: "chat",
    handle: async (at) => {
      const send = await messageFor(at);
      if (!send) return;
      for (const [id, one] of answers) if (one.at && one.at < Date.now() - ANSWER_KEPT) answers.delete(id);
      const answer = randomUUID();
      const held: Answer = { agent: at.params.id, asker: askerOf(at.who) };
      answers.set(answer, held);
      const landed = (done: object) => Object.assign(held, { done, at: Date.now() });
      send().then(
        (handled) => landed(handled ?? { text: "", steps: 0, cost: 0 }),
        (error) => {
          console.error(`${at.params.id}: a message sent with chat/start failed`, error);
          landed({ failed: error instanceof Error ? error.message : String(error) });
        },
      );
      json(at.response, { answer }, 202);
    },
  },
  {
    method: "GET",
    path: "/api/agents/:id/chat/files/:file",
    does: "A file in a conversation, sent or handed over in a reply, from the agent's memory: only to whoever sent it or asked for that reply, or to anybody signed in when a shared conversation names it. A picture or a PDF opens in the browser, and anything else downloads. Each one served is in the memory's audit log. A 404 means it is not theirs, its conversation was deleted, or it is no longer in the memory.",
    token: true,
    needsApiChannel: true,
    member: "filtered",
    handle: async ({ request, response, context, params, who }) => {
      const agent = context.agent(params.id);
      const asked = may(who, params.id, "chat") ? chatFileFor(agent, params.file, askerOf(who)) : undefined;
      const file = asked ?? (who?.kind === "token" ? undefined : sharedChatFile(agent, params.file));
      const data = file && (await readFile(file.path).catch(() => undefined));
      if (!file || !data) throw new NotFound("No such file.");
      // Written down before it is served, and refused when it cannot be.
      await record(agent, "serve", relative(agent.memory.folder, file.path), from(request), { to: "chat" });
      response.writeHead(200, {
        ...chatFileHeaders(file),
        "cache-control": "private, max-age=3600",
        "x-content-type-options": "nosniff",
        "x-robots-tag": "noindex, nofollow, noarchive",
        "referrer-policy": "no-referrer",
      });
      response.end(data);
    },
  },
  {
    method: "GET",
    path: "/api/agents/:id/chat/answers/:answer",
    does: 'What a message sent with chat/start came to: {"going": true} until it is done, then what the chat route answers, or {"failed": "why"}. A 404 means it is no longer held: it was collected over an hour ago or the service restarted, so read the conversation instead.',
    token: true,
    needsApiChannel: true,
    member: "chat",
    handle: ({ response, params, who }) => {
      const held = answers.get(params.answer);
      if (!held || held.agent !== params.id || held.asker !== askerOf(who)) throw new NotFound("No answer with that id.");
      json(response, held.done ?? { going: true });
    },
  },
  {
    method: "POST",
    path: "/api/agents/:id/chat/stop",
    does: "Stop the reply going in a conversation, by the thread the chat was sent with. Its chat call then answers with what stopped it.",
    takes: '{"thread": "..."}',
    token: true,
    needsApiChannel: true,
    member: "chat",
    handle: async ({ request, response, context, params, who }) => {
      const agent = context.agent(params.id);
      const { thread } = await body(request, z.object({ thread: z.string().min(1) }));
      const runId = stopReply(current(chatThread(agent.id, thread, who)));
      json(response, { stopped: Boolean(runId), ...(runId && { runId }) });
    },
  },
  {
    method: "POST",
    path: "/api/agents/:id/threads/:thread/rename",
    does: "Give a conversation started over the API a name, by the thread it was started with. An empty one goes back to the name it was given when it started.",
    takes: '{"label": "..."}',
    token: true,
    needsApiChannel: true,
    handle: async ({ request, response, context, params }) => {
      const agent = context.agent(params.id);
      // Where the chat route keeps a token's thread, so a token names only a
      // conversation started over the API, never one from the page or a channel.
      const thread = `${agent.id}/api-${decodeURIComponent(params.thread)}`;
      const { label: named } = await body(request, z.object({ label: z.string().trim().max(200) }));
      label(thread, named);
      json(response, { thread, label: named || null });
    },
  },
  {
    method: "POST",
    path: "/api/agents/:id/model",
    does: "Pick a model on the fly: for one routine, or one chat, which is also what the same person's new chats then start on. An empty model takes the pick back, and \"auto\" or \"best\" puts a chat on Auto or Best available. Somebody invited picks for a conversation of their own, from what model.models names.",
    takes: '{"scope": "routine:<id>" | "chat:<thread>", "model": "...", "auto", "best" or ""}',
    member: "chat",
    handle: async ({ request, response, context, params, who }) => {
      const agent = context.agent(params.id);
      const { scope, model } = await body(
        request,
        z.object({ scope: z.string().regex(/^(routine:.+|chat:.+)$/, "routine:<id> or chat:<thread>"), model: z.string().trim() }),
      );
      if (scope.startsWith("routine:") && !agent.jobs.some((one) => one.id === scope.slice(8))) {
        throw new BadRequest(`${agent.id} has no routine called ${scope.slice(8)}.`);
      }
      if (model === AUTO && !scope.startsWith("chat:")) throw new BadRequest("Auto is a pick for a chat. A routine keeps the model it names.");
      if (model === AUTO && !quickFor(agent.model)) throw new BadRequest(`${agent.id} has no quick model to hand a message to. Set model.quickModel in the config.`);
      if (model === BEST && !scope.startsWith("chat:")) throw new BadRequest("Best available is a pick for a chat. A routine keeps the model it names.");
      if (model && model !== AUTO && model !== BEST && !models(agent).some((one) => one.model === model)) {
        throw new BadRequest(`${model} is not on offer here. GET /api/models lists what is.`);
      }
      if (who?.kind !== "member" && scope.startsWith("chat:")) threadFor(who, scope.slice(5));
      if (who?.kind === "member") {
        if (!scope.startsWith("chat:")) throw new BadRequest("Somebody invited picks a model for a conversation of their own.");
        threadFor(who, scope.slice(5), true);
        if (model && !models(agent).some((one) => one.short && one.model === model)) throw new BadRequest(`${model} is not one the owner offers.`);
      }
      choose(agent.id, scope as Scope, model);
      if (scope.startsWith("chat:")) choose(agent.id, personScope(who)!, model);
      json(response, summaryFor(agent, who));
    },
  },
  {
    method: "POST",
    path: "/api/agents/:id/mcp",
    does: "MCP server (Streamable HTTP, JSON-RPC 2.0) for that agent: exposes its connections, tools, centralized skills, and runnable routines to external coding CLIs. Optional ?tools=a,b filter.",
    takes: '{"jsonrpc": "2.0", "id": 1, "method": "tools/list"}',
    token: true,
    needsApiChannel: true,
    handle: async ({ request, response, context, params, url }) => {
      const agent = context.agent(params.id);
      const message = await body(request, z.unknown());
      const filter = url.searchParams
        .get("tools")
        ?.split(",")
        .map((s) => s.trim())
        .filter(Boolean);
      const controller = new AbortController();
      request.on("close", () => controller.abort());
      const result = await handleMcp(agent, message, {
        tools: filter?.length ? filter : undefined,
        runRoutine: (a, r, args) => context.clock.fire(a, r, args, "mcp"),
        signal: controller.signal,
      });
      if (result === null) {
        response.writeHead(202).end();
        return;
      }
      json(response, result);
    },
  },
  {
    method: "GET",
    path: "/api/agents/:id/mcp",
    does: "Stateless Streamable HTTP MCP endpoint rejects GET with 405 Method Not Allowed (use POST).",
    token: true,
    needsApiChannel: true,
    handle: ({ response }) => {
      response.writeHead(405, { allow: "POST", "content-type": "application/json; charset=utf-8" });
      response.end(JSON.stringify({ error: "Use POST for MCP JSON-RPC requests." }));
    },
  },
  {
    method: "POST",
    path: "/api/mcp",
    does: "MCP server (Streamable HTTP, JSON-RPC 2.0): picks the token's agent, or ?agent=<id>, or the single API-enabled agent.",
    takes: '{"jsonrpc": "2.0", "id": 1, "method": "tools/list"}',
    token: true,
    handle: async ({ request, response, context, url, who }) => {
      const requested = url.searchParams.get("agent")?.trim();
      const scoped = who?.kind === "token" ? who.token.agent : undefined;
      if (scoped && requested && requested !== scoped) {
        return json(response, { error: `This token is for ${scoped}, and reaches nothing else.` }, 403);
      }
      let agent: Agent | undefined;
      if (scoped || requested) {
        agent = context.agent((scoped ?? requested)!);
      } else {
        const candidates = [...context.agents().values()].filter((one) => (who?.kind === "token" ? onTheApi(one) : true));
        if (candidates.length === 1) {
          agent = candidates[0];
        } else if (candidates.length === 0) {
          throw new NotFound("No agent with an api channel is loaded.");
        } else {
          throw new BadRequest(`More than one agent is loaded (${candidates.map((one) => one.id).join(", ")}). Name one with ?agent=<id>, /api/agents/<id>/mcp, or an agent-scoped token.`);
        }
      }
      if (who?.kind === "token" && !onTheApi(agent)) {
        return json(response, { error: `${agent.id} has no api channel, so a token cannot reach it. Bind one to open it.` }, 403);
      }
      const message = await body(request, z.unknown());
      const filter = url.searchParams
        .get("tools")
        ?.split(",")
        .map((s) => s.trim())
        .filter(Boolean);
      const controller = new AbortController();
      request.on("close", () => controller.abort());
      const result = await handleMcp(agent, message, {
        tools: filter?.length ? filter : undefined,
        runRoutine: (a, r, args) => context.clock.fire(a, r, args, "mcp"),
        signal: controller.signal,
      });
      if (result === null) {
        response.writeHead(202).end();
        return;
      }
      json(response, result);
    },
  },
  {
    method: "GET",
    path: "/api/mcp",
    does: "Stateless Streamable HTTP MCP endpoint rejects GET with 405 Method Not Allowed (use POST).",
    token: true,
    handle: ({ response }) => {
      response.writeHead(405, { allow: "POST", "content-type": "application/json; charset=utf-8" });
      response.end(JSON.stringify({ error: "Use POST for MCP JSON-RPC requests." }));
    },
  },
  {
    method: "POST",
    path: "/api/agents/:id/routine/:routine",
    does: "Run one of that agent's routines now, rather than waiting for its cron line. Takes what that routine's input shape says.",
    takes: 'whatever the routine declares, as JSON or as a query string: {"text": "..."}',
    token: true,
    needsApiChannel: true,
    member: "run",
    handle: async ({ request, response, context, params, url, who }) => {
      const agent = context.agent(params.id);
      const routine = agent.jobs.find((one: Job) => one.id === params.routine);
      if (!routine) throw new NotFound(`${agent.id} has no routine called ${JSON.stringify(params.routine)}.`);
      // Started by a message on its channel only: here the sender would be whoever called.
      if (routine.channels) throw new BadRequest(`${routine.id} answers ${agent.id}'s ${routine.channels.join(" and ")} channel, and only a message there starts it.`);

      // A query string for the one-liner case, a body for anything with
      // newlines or numbers in it, and the body wins where they overlap.
      // Everything in a query string is a string, so a routine that wants a number
      // says z.coerce.number().
      const sent = {
        ...Object.fromEntries(url.searchParams),
        ...(await body(request, z.record(z.string(), z.unknown()))),
      };

      // Checked here rather than left to the run, because the run is started
      // and not awaited: a caller that sent the wrong thing would otherwise get
      // "started" and have to go and read a failed run to find out it was not.
      try {
        checkArgs(routine, sent);
      } catch (error) {
        return json(response, { error: (error as Error).message }, 400);
      }

      // Somebody invited runs it as themselves, so it reaches their own sign-ins and not the owner's.
      void asPerson(who?.kind === "member" ? who.email : undefined, () => context.clock.fire(agent, routine, sent, channelOf(request)));
      json(response, { started: `${agent.id}/${routine.id}`, log: `/api/agents/${agent.id}/log` });
    },
  },
  {
    method: "POST",
    path: "/api/agents/:id/trial/:routine",
    does: "Run one of that agent's routines as a trial, as its files are now, and answer when it ends: it reads for real, and every message and email it would have sent is held back and listed instead. A question for a person ends it.",
    takes: 'whatever the routine declares, as JSON or as a query string: {"text": "..."}',
    handle: async ({ request, response, context, params, url }) => {
      const agent = context.agent(params.id);
      const sent = {
        ...Object.fromEntries(url.searchParams),
        ...(await body(request, z.record(z.string(), z.unknown()))),
      };
      try {
        json(response, await tryJob(agent, params.routine, { input: sent, source: channelOf(request), through: context.clock }));
      } catch (error) {
        throw new BadRequest((error as Error).message);
      }
    },
  },

  // Writing, and the tokens themselves. The account and nothing else.
  {
    method: "POST",
    path: "/api/agents/:id/file",
    does: "Write a file in that agent's folder back. Markdown only: code is edited where the type checker runs.",
    takes: '{"path": "skills/x.md", "content": "..."}',
    handle: async ({ request, response, context, params }) => {
      const agent = context.agent(params.id);
      const { path, content } = await body(request, z.object({ path: z.string(), content: z.string() }));
      if (!editable(path)) {
        return json(response, { error: `${path} is not markdown, so it cannot be written from here.` }, 400);
      }
      const written = await save(params.id, path, content);
      if (path.startsWith("skills/")) {
        agent.skills = await allSkillsFor(agent.folder);
      }
      json(response, written);
    },
  },
  {
    method: "POST",
    path: "/api/runs/:id/archive",
    does: "Archive a run, or bring it back. It is kept whole either way: the log leaves an archived run out.",
    takes: '{"archived": true}',
    handle: async ({ request, response, params }) => {
      const { archived } = await body(request, z.object({ archived: z.boolean() }));
      const at = archived ? new Date().toISOString() : null;
      if (someonesRun(params.id)) throw new NotFound("No run with that id.");
      if (db.prepare("update runs set archived = ? where id = ?").run(at, params.id).changes === 0) throw new NotFound("No run with that id.");
      json(response, { id: params.id, archived: at });
    },
  },
  {
    method: "POST",
    path: "/api/runs/:id/answer",
    does: "Answer a job that stopped to ask something, from here rather than on the channel it asked on.",
    takes: '{"text": "..."}',
    handle: async ({ request, response, context, params }) => {
      const { text } = await body(request, z.object({ text: z.string().trim().min(1) }));
      if (someonesRun(params.id)) throw new NotFound("No run with that id.");
      json(response, await answer(params.id, text, context.agents()));
    },
  },
  {
    method: "POST",
    path: "/api/runs/:id/carry-on",
    does: "Pick up a job's prompt or a reply in a conversation that the service stopped in the middle of, or that ran out of steps, in the same run, from where it stopped. One that ran out of steps is given as many again. A reply's answer goes in its conversation.",
    handle: ({ response, context, params }) => {
      if (someonesRun(params.id)) throw new NotFound("No run with that id.");
      let run;
      try {
        run = stopped(params.id);
      } catch (error) {
        throw new BadRequest((error as Error).message);
      }
      const agent = context.agent(run.agent);
      if (run.thread) {
        if (replyGoing(run.thread)) throw new BadRequest("A reply is going in that conversation now. Carry this one on once it has finished.");
        void carryOnReply(agent, params.id).catch((error) => console.error(`${agent.id}: carrying on ${params.id} failed`, error));
        json(response, { carrying: params.id, log: `/api/runs/${params.id}` });
        return;
      }
      const job = agent.jobs.find((one: Job) => one.id === run.job);
      if (!job || job.run) throw new BadRequest(`${agent.id} no longer has a prompt job called ${run.job}, so there is nothing to carry on with.`);
      if (context.clock.running().includes(`${agent.id}/${job.id}`)) {
        throw new BadRequest(`${agent.id}/${job.id} is running now. Carry this one on once it has finished.`);
      }
      void context.clock.carryOn(agent, job, params.id);
      json(response, { carrying: params.id, log: `/api/runs/${params.id}` });
    },
  },
  {
    method: "POST",
    path: "/api/threads/:thread/rename",
    does: "Give a conversation a name. An empty one goes back to the name it was given when it started.",
    takes: '{"label": "..."}',
    member: "filtered",
    handle: async ({ request, response, params, who }) => {
      const thread = threadFor(who, decodeURIComponent(params.thread));
      if (!may(who, thread.split("/")[0], "chat")) throw new NotFound("No such conversation.");
      const { label: named } = await body(request, z.object({ label: z.string().trim().max(200) }));
      label(thread, named);
      json(response, { thread, label: named || null });
    },
  },
  {
    method: "POST",
    path: "/api/threads/:thread/archive",
    does: "Archive a conversation, or bring it back. It is kept, and the agent still remembers it.",
    takes: '{"archived": true}',
    member: "filtered",
    handle: async ({ request, response, params, who }) => {
      const thread = threadFor(who, decodeURIComponent(params.thread));
      if (!may(who, thread.split("/")[0], "chat")) throw new NotFound("No such conversation.");
      const { archived } = await body(request, z.object({ archived: z.boolean() }));
      const at = archived ? new Date().toISOString() : null;
      db.prepare("insert into threads (thread, archived) values (?, ?) on conflict (thread) do update set archived = excluded.archived").run(thread, at);
      json(response, { thread, archived: at });
    },
  },
  {
    method: "POST",
    path: "/api/threads/:thread/pin",
    does: "Pin a conversation to the top of the list, or take the pin off.",
    takes: '{"pinned": true}',
    member: "filtered",
    handle: async ({ request, response, params, who }) => {
      const thread = threadFor(who, decodeURIComponent(params.thread));
      if (!may(who, thread.split("/")[0], "chat")) throw new NotFound("No such conversation.");
      const { pinned } = await body(request, z.object({ pinned: z.boolean() }));
      const at = pinned ? new Date().toISOString() : null;
      // Its place was among the others of where it was.
      db.prepare("insert into threads (thread, pinned) values (?, ?) on conflict (thread) do update set pinned = excluded.pinned, place = null").run(thread, at);
      json(response, { thread, pinned: at });
    },
  },
  {
    method: "POST",
    path: "/api/threads/:thread/share",
    does: "Share a conversation, or stop sharing it. Anybody signed in here may then read it at /shared/<thread>, and only whoever could write in it before still can.",
    takes: '{"shared": true}',
    member: "filtered",
    handle: async ({ request, response, params, who }) => {
      const thread = threadFor(who, decodeURIComponent(params.thread));
      if (!may(who, thread.split("/")[0], "chat")) throw new NotFound("No such conversation.");
      const { shared } = await body(request, z.object({ shared: z.boolean() }));
      const at = shared ? new Date().toISOString() : null;
      db.prepare("insert into threads (thread, shared) values (?, ?) on conflict (thread) do update set shared = excluded.shared").run(thread, at);
      json(response, { thread, shared: at });
    },
  },
  {
    method: "POST",
    path: "/api/threads/:thread/group",
    does: "File a conversation under one of its agent's groups, or under none with null.",
    takes: '{"group": 1}',
    member: "filtered",
    handle: async ({ request, response, params, who }) => {
      const thread = threadFor(who, decodeURIComponent(params.thread));
      if (!may(who, thread.split("/")[0], "chat")) throw new NotFound("No such conversation.");
      const { group } = await body(request, z.object({ group: z.number().int().nullable() }));
      if (group !== null && !db.prepare("select 1 from thread_groups where id = ? and agent = ? and owner is ?").get(group, thread.split("/")[0], memberOf(who))) {
        throw new NotFound("No such group.");
      }
      db.prepare("insert into threads (thread, group_id) values (?, ?) on conflict (thread) do update set group_id = excluded.group_id, place = null").run(thread, group);
      json(response, { thread, group });
    },
  },
  {
    method: "POST",
    path: "/api/agents/:id/order",
    does: "Put conversations in the order given, among those pinned or in one group. Somebody invited orders only their own.",
    takes: '{"threads": ["..."]}',
    member: "chat",
    handle: async ({ request, response, context, params, who }) => {
      context.agent(params.id);
      const { threads } = await body(request, z.object({ threads: z.array(z.string().min(1)).max(500) }));
      for (const thread of threads) {
        if (!thread.startsWith(`${params.id}/`)) throw new NotFound("No such conversation.");
        threadFor(who, thread);
      }
      const place = db.prepare("insert into threads (thread, place) values (?, ?) on conflict (thread) do update set place = excluded.place");
      threads.forEach((thread, at) => place.run(thread, at));
      json(response, { threads });
    },
  },
  {
    method: "GET",
    path: "/api/agents/:id/groups",
    does: "The groups that agent's conversations can be filed under, by name. Each person has their own.",
    member: "chat",
    handle: ({ response, context, params, who }) => {
      context.agent(params.id);
      json(response, db.prepare("select id, name from thread_groups where agent = ? and owner is ? order by name collate nocase").all(params.id, memberOf(who)));
    },
  },
  {
    method: "POST",
    path: "/api/agents/:id/groups",
    does: "Make a group to file that agent's conversations under.",
    takes: '{"name": "..."}',
    member: "chat",
    handle: async ({ request, response, context, params, who }) => {
      context.agent(params.id);
      const { name } = await body(request, z.object({ name: z.string().trim().min(1).max(100) }));
      const made = db.prepare("insert into thread_groups (agent, name, owner) values (?, ?, ?)").run(params.id, name, memberOf(who));
      json(response, { id: Number(made.lastInsertRowid), name });
    },
  },
  {
    method: "POST",
    path: "/api/agents/:id/groups/:group/rename",
    does: "Give a group another name.",
    takes: '{"name": "..."}',
    member: "chat",
    handle: async ({ request, response, params, who }) => {
      const { name } = await body(request, z.object({ name: z.string().trim().min(1).max(100) }));
      if (db.prepare("update thread_groups set name = ? where id = ? and agent = ? and owner is ?").run(name, Number(params.group), params.id, memberOf(who)).changes === 0) {
        throw new NotFound("No such group.");
      }
      json(response, { id: Number(params.group), name });
    },
  },
  {
    method: "POST",
    path: "/api/agents/:id/groups/:group/delete",
    does: "Delete a group. Its conversations are kept, and go back to the list ungrouped.",
    member: "chat",
    handle: ({ response, params, who }) => {
      const id = Number(params.group);
      if (db.prepare("delete from thread_groups where id = ? and agent = ? and owner is ?").run(id, params.id, memberOf(who)).changes === 0) throw new NotFound("No such group.");
      db.prepare("update threads set group_id = null where group_id = ?").run(id);
      json(response, { deleted: id });
    },
  },
  {
    method: "POST",
    path: "/api/threads/:thread/fork",
    does: "Start a new conversation from one, with what was said up to and including one message. The first goes on as it was.",
    takes: '{"through": "the id of a message in it"}',
    member: "filtered",
    handle: async ({ request, response, params, who }) => {
      const thread = threadFor(who, decodeURIComponent(params.thread));
      const agent = thread.split("/")[0];
      if (!may(who, agent, "chat")) throw new NotFound("No such conversation.");
      const { through } = await body(request, z.object({ through: z.number().int() }));
      const to = `${agent}/${randomUUID()}`;
      const copied = branch(thread, through, to);
      if (!copied) throw new BadRequest("There is no message with that id in this conversation.");
      // A member's stays theirs, and the name says where it came from.
      const was = db.prepare("select label, owner from threads where thread = ?").get(thread) as { label: string | null; owner: string | null } | undefined;
      db.prepare("insert into threads (thread, label, owner) values (?, ?, ?)").run(to, was?.label ? `${was.label} (fork)` : null, was?.owner ?? null);
      json(response, { thread: to, messages: copied });
    },
  },
  {
    method: "POST",
    path: "/api/threads/:thread/forget",
    does: "Forget one conversation.",
    member: "filtered",
    handle: ({ response, params, who }) => {
      const thread = threadFor(who, decodeURIComponent(params.thread));
      if (!may(who, thread.split("/")[0], "chat")) throw new NotFound("No such conversation.");
      forget(thread);
      json(response, { forgotten: thread });
    },
  },
  {
    method: "GET",
    path: "/api/keys",
    does: "The names .env sets, and whether chloe.config.ts hands each over. Never a value.",
    handle: async ({ response }) => json(response, await keysUsed()),
  },
  {
    method: "POST",
    path: "/api/keys",
    does: "Write NAME=value lines into .env, each replacing the line that name had. Only CHLOE_ names, one line each, except one name given JSON, which goes in on one line. The settings are read again at once.",
    takes: '{"lines": "CHLOE_CONNECTIONS_BRAVE_API_KEY=..."}',
    handle: async ({ request, response }) => {
      const { lines } = await body(request, z.object({ lines: z.string() }));
      // A client file pasted whole is JSON over many lines, and goes in as one.
      const whole = /^\s*(CHLOE_[A-Z0-9_]+)=(\{[\s\S]*\})\s*$/.exec(lines);
      const flat = whole && (() => { try { return JSON.stringify(JSON.parse(whole[2])); } catch { return undefined; } })();
      const given = whole && flat ? { [whole[1]]: flat } : readEnvFile(lines);
      if (!Object.keys(given).length) throw new BadRequest("No NAME=value line in that.");
      try {
        writeEnv(given);
      } catch (error) {
        throw new BadRequest((error as Error).message);
      }
      json(response, await keysUsed());
    },
  },
  {
    method: "POST",
    path: "/api/keys/:name/remove",
    does: "Take that name's line out of .env.",
    handle: async ({ response, params }) => {
      try {
        writeEnv({ [params.name]: null });
      } catch (error) {
        throw new BadRequest((error as Error).message);
      }
      json(response, await keysUsed());
    },
  },
  {
    method: "GET",
    path: "/api/config/settings",
    does: "Each setting the Configuration page changes: its value (never a secret's), whether it is set, and whether the file says it plainly, from .env, or as code.",
    handle: async ({ response }) => json(response, await configFields()),
  },
  {
    method: "GET",
    path: "/api/config/sections",
    does: "Each plugin's section of the Configuration page, the services mail can be sent with, and the ways to reach a model, in their default order.",
    handle: ({ response }) =>
      json(response, {
        sections: PLUGINS.flatMap((one) => (one.configuration ? [{ id: one.name, ...one.configuration }] : [])),
        emailProviders: Object.entries(providers()).map(([name, one]) => [name, one.label ?? name]),
        routes: ROUTES,
      }),
  },
  {
    method: "POST",
    path: "/api/config/settings",
    does: "Change settings in chloe.config.ts in one save, a secret into .env and named in the config. null puts the default back. Refused where the file says it as code.",
    takes: '{"changes": [{"path": "connections.google.account", "value": "you@gmail.com"}]}',
    handle: async ({ request, response }) => {
      const { changes } = await body(request, z.object({ changes: z.array(z.object({ path: z.string(), value: z.unknown() })).min(1) }));
      try {
        await changeSettings(changes.map((one) => ({ path: one.path, value: one.value ?? null })));
      } catch (error) {
        if (error instanceof NotFound) throw error;
        throw new BadRequest(error instanceof InCode ? `${error.message}` : (error as Error).message);
      }
      json(response, await configFields());
    },
  },
  {
    method: "GET",
    path: "/api/config",
    does: "The text of chloe.config.ts.",
    handle: async ({ response }) => json(response, { text: await configText() }),
  },
  {
    method: "POST",
    path: "/api/config",
    does: "Write chloe.config.ts. Loaded and type checked first, as the next reload would, and put back with the reason when it fails.",
    takes: '{"text": "the whole file"}',
    handle: async ({ request, response }) => {
      const { text } = await body(request, z.object({ text: z.string().min(1) }));
      try {
        await saveConfig(text);
      } catch (error) {
        if (error instanceof NotFound) throw error;
        throw new BadRequest((error as Error).message);
      }
      json(response, { ok: true });
    },
  },
  {
    method: "GET",
    path: "/api/tokens",
    does: "Every token, revoked ones included. Never the secrets: they were not kept.",
    handle: ({ response }) => json(response, tokens()),
  },
  {
    method: "POST",
    path: "/api/tokens",
    does: "Make a token. The only time the secret exists in one piece is in this reply. With an agent, it reaches that agent and nothing else.",
    takes: '{"name": "what it is for", "agent": "optional, the one agent it reaches"}',
    handle: async ({ request, response, context }) => {
      const { name, agent } = await body(request, z.object({ name: z.string().trim().min(1), agent: z.string().optional() }));
      if (agent) context.agent(agent);
      const { secret, token } = makeToken(name, agent || undefined);
      json(response, { ...token, secret });
    },
  },
  {
    method: "POST",
    path: "/api/tokens/:id/revoke",
    does: "Stop a token working, now.",
    handle: ({ response, params }) => json(response, revokeToken(params.id)),
  },

  // Where an agent remembers things. Every agent has one, and none of these
  // takes a token: see memory.ts for why every read is written down first.
  {
    method: "GET",
    path: "/api/agents/:id/memory",
    does: "That agent's memory as a tree. Empty when it has never written anything. Recorded like a read.",
    member: "memory",
    handle: async ({ request, response, context, params }) =>
      json(response, await memoryTree(context.agent(params.id), from(request))),
  },
  {
    method: "GET",
    path: "/api/agents/:id/memory/file",
    does: "One file as text, for editing. Takes ?path=. Written to the audit log before it is sent.",
    member: "memory",
    handle: async ({ request, response, context, params, url }) => {
      const path = url.searchParams.get("path");
      if (!path) return json(response, { error: "No path." }, 400);
      const found = await memoryOpen(context.agent(params.id), path, from(request));
      if (!found) throw new NotFound(`Nothing at ${path}.`);
      json(response, found);
    },
  },
  {
    method: "POST",
    path: "/api/agents/:id/memory/file",
    does: "Write a file back. A commit too, when the memory is a repo and the agent says to commit.",
    takes: '{"path": "01_projects/x.html", "content": "..."}',
    handle: async ({ request, response, context, params }) => {
      const { path, content } = await body(request, z.object({ path: z.string(), content: z.string() }));
      json(response, await memorySave(context.agent(params.id), path, content, from(request)));
    },
  },
  {
    method: "POST",
    path: "/api/agents/:id/memory/rename",
    does: "Move a file or a folder inside that memory.",
    takes: '{"from": "a.html", "to": "b/a.html"}',
    handle: async ({ request, response, context, params }) => {
      const moved = await body(request, z.object({ from: z.string().min(1), to: z.string().min(1) }));
      json(response, await memoryRename(context.agent(params.id), moved.from, moved.to, from(request)));
    },
  },
  {
    method: "POST",
    path: "/api/agents/:id/memory/delete",
    does: "Delete a file or a folder. In a repo, git still has it.",
    takes: '{"path": "a.html"}',
    handle: async ({ request, response, context, params }) => {
      const { path } = await body(request, z.object({ path: z.string().min(1) }));
      json(response, await memoryDelete(context.agent(params.id), path, from(request)));
    },
  },
  {
    method: "GET",
    path: "/api/agents/:id/memory/pass",
    does: "A pass to show that memory's files in a frame, for ten minutes. See pass.ts.",
    member: "memory",
    handle: ({ request, response, context, params }) => {
      const pass = makePass(context.agent(params.id).id, from(request));
      json(response, { pass, at: `/memory/${encodeURIComponent(pass)}` });
    },
  },
  {
    method: "GET",
    path: "/api/agents/:id/memory/log",
    does: "That agent's audit log: every file read, served, written, moved or deleted, when, and from where.",
    handle: async ({ response, context, params, url }) =>
      json(
        response,
        await memoryLog(context.agent(params.id), Math.min(Number(url.searchParams.get("limit") ?? 200), 1000)),
      ),
  },
  {
    method: "GET",
    path: "/api/agents/:id/memory/git",
    does: "Source control for that memory, when it is a repo: what changed, the branch, and the recent history.",
    handle: async ({ response, context, params }) => json(response, await memoryGit(context.agent(params.id))),
  },
  {
    method: "POST",
    path: "/api/agents/:id/memory/git/commit",
    does: "Commit everything that changed in that memory.",
    takes: '{"message": "..."}',
    handle: async ({ request, response, context, params }) => {
      const { message } = await body(request, z.object({ message: z.string() }));
      json(response, await memoryCommit(context.agent(params.id), message, from(request)));
    },
  },
  {
    method: "POST",
    path: "/api/agents/:id/memory/git/push",
    does: "Push that memory's commits. Says where they went, because this is what sends them off the box.",
    handle: async ({ request, response, context, params }) =>
      json(response, await memoryPush(context.agent(params.id), from(request))),
  },
  {
    method: "POST",
    path: "/api/agents/:id/memory/git/pull",
    does: "Pull, fast-forward only.",
    handle: async ({ request, response, context, params }) =>
      json(response, await memoryPull(context.agent(params.id), from(request))),
  },

  // What an agent changed: the commits in its memory and in its own folder.
  // A memory's are recorded like any read of it, so none of these takes a token.
  {
    method: "GET",
    path: "/api/agents/:id/changes",
    does: "Commits to that agent's memory and own folder, newest first, the ones it made since somebody last looked marked new. Takes ?in=memory|folder, ?path= for one file's history, and ?limit=, at most 200.",
    handle: async ({ request, response, context, params, url }) =>
      json(
        response,
        await agentChanges(
          context.agent(params.id),
          {
            place: placeOf(url.searchParams.get("in")),
            path: url.searchParams.get("path") || undefined,
            limit: Math.min(Number(url.searchParams.get("limit") ?? 50) || 50, 200),
          },
          from(request),
        ),
      ),
  },
  {
    method: "GET",
    path: "/api/agents/:id/changes/:change",
    does: "One commit and its diff, cut to that agent's part of the repository. Takes ?in=memory|folder.",
    handle: async ({ request, response, context, params, url }) => {
      const place = placeOf(url.searchParams.get("in"));
      if (!place) return json(response, { error: "Say which: ?in=memory or ?in=folder." }, 400);
      json(response, await agentChange(context.agent(params.id), place, params.change, from(request)));
    },
  },
  {
    method: "POST",
    path: "/api/agents/:id/changes/seen",
    does: "Everything that agent has changed up to now has been looked at.",
    handle: ({ response, context, params }) => json(response, agentSeen(context.agent(params.id))),
  },
  {
    method: "POST",
    path: "/api/agents/:id/changes/:change/undo",
    does: "Put every file one commit changed back how it was, and commit that. Refused when a file has changed since.",
    takes: '{"in": "memory"}',
    handle: async ({ request, response, context, params }) => {
      const { in: place } = await body(request, z.object({ in: z.enum(["memory", "folder"]) }));
      json(response, await agentUndo(context.agent(params.id), place, params.change, from(request)));
    },
  },
];

/** Signing in with a password or a link: `signing` hands back the session, or throws why not. */
/** The plugin that sends the runtime's own mail to a person, when there is one and it is set up, and the page has an address to link to. */
function personMail() {
  const sender = PLUGINS.find((one) => one.alerts)?.alerts?.toPerson;
  return sender?.ready() && settings.serve.url.trim() ? sender : undefined;
}

const canMailPasswordLinks = (): boolean => Boolean(personMail());

/** Mails somebody invited a password link. Says so in the log when it could not, and never throws. */
async function mailPasswordLink(email: string, name: string): Promise<void> {
  const link = `${settings.serve.url.trim().replace(/\/+$/, "")}/password/${passwordLink(email)}`;
  try {
    await personMail()?.send(
      email,
      "Choose a new password",
      `${name ? `Hello ${name},\n\n` : ""}Somebody asked for a new password for ${email}. Open this link to choose one. ` +
        `It works once, for a day:\n\n${link}\n\nIf it was not you, do nothing: your password stays as it is.\n`,
    );
  } catch (error) {
    console.error(`could not mail ${email} a password link:`, (error as Error).message);
  }
}

function wayIn({ request, response }: At, signing: () => string, owner = true): void {
  try {
    // The same value twice: the cookie for a browser, and the body for
    // anything that is not one.
    const token = signing();
    // A new address is mailed for the owner's account. Somebody invited
    // signing in is not the account being used from somewhere new.
    if (owner) signedInFrom(from(request));
    response.setHeader("set-cookie", [...setCookie(token, overHttps(request)), viewCookie("", overHttps(request))]);
    json(response, { ok: true, token });
  } catch (error) {
    json(response, { error: (error as Error).message }, 401);
  }
}

/** Every route: the ones above, then each plugin's. */
function allRoutes(): Route[] {
  return [...routes, ...PLUGINS.flatMap((one) => one.routes ?? [])];
}

/** Every route as GET /api lists it: what it does, and who may call it. */
export function routeList() {
  return allRoutes().map((one) => ({
    method: one.method,
    path: one.path,
    does: one.does,
    takes: one.takes,
    who: one.open ? "anybody" : one.token ? "account or token" : "account",
    member: one.member,
    needsApiChannel: one.needsApiChannel || undefined,
  }));
}

/** The route whose path matches, with whatever its `:parts` caught. */
function match(method: string, path: string): { route: Route; params: Record<string, string> } | undefined {
  const parts = path.split("/").filter(Boolean);
  for (const route of allRoutes()) {
    if (route.method !== method) continue;
    const wanted = route.path.split("/").filter(Boolean);
    if (wanted.length !== parts.length) continue;
    const params: Record<string, string> = {};
    let ok = true;
    for (let at = 0; at < wanted.length; at++) {
      if (wanted[at].startsWith(":")) params[wanted[at].slice(1)] = parts[at];
      else if (wanted[at] !== parts[at]) {
        ok = false;
        break;
      }
    }
    if (ok) return { route, params };
  }
}

export function serve(options: {
  host: string;
  port: number;
  agents: () => Map<string, Agent>;
  clock: Clock;
  /** What the running channels answer, asked again on every request because a channel can start or stop. */
  channels: () => ChannelRoute[];
  /** The port already held by `claimPort`, which the server takes over in place of opening its own. */
  heldPort?: PortHolder;
  /** Serve the page over HTTPS with this, to every address, as `npx chloe --remote` does. Needs `heldPort`. */
  certificate?: Certificate;
}): PortHolder {
  const context: Context = {
    agents: options.agents,
    agent(name) {
      const found = options.agents().get(name);
      if (!found) throw new NotFound(`There is no agent called ${JSON.stringify(name)}.`);
      return found;
    },
    clock: options.clock,
    body,
    json,
  };

  const handle = async (request: IncomingMessage, response: ServerResponse): Promise<void> => {
    let url: URL;
    let path: string;
    try {
      // Parsed inside the try on purpose: a path or Host the parser cannot
      // read throws here, and that must be a 400 and never a dead process.
      url = new URL(request.url ?? "/", `http://${request.headers.host ?? "localhost"}`);
      path = url.pathname.replace(/\/+$/, "") || "/";
    } catch {
      return void json(response, { error: "That address cannot be read." }, 400);
    }
    try {
      const channel = options.channels().find((one) => one.path === path && (one.methods ?? ["POST"]).includes(request.method as "GET" | "POST"));
      if (channel) return await channel.handle(request, response);
      if (path === "/api" || path.startsWith("/api/")) return await api(request, response, path, url, context);
      if (path.startsWith("/memory/") && request.method === "GET") return await framed(request, response, url, context);
      await servePage(response, path);
    } catch (error) {
      if (error instanceof NotFound) return json(response, { error: error.message }, 404);
      if (error instanceof BadRequest) return json(response, { error: error.message }, 400);
      if (error instanceof Refused) return json(response, { error: error.message }, error.status);
      console.error(`${request.method} ${path}:`, error);
      json(response, { error: error instanceof Error ? error.message : String(error) }, 500);
    }
  };

  if (options.certificate && options.heldPort) return bothWays(options.heldPort, handle, options.certificate);
  const server = createServer(handle);
  // The port this copy opened first thing, now handed to the server, so it is
  // never free in between for a second copy to take.
  if (options.heldPort) server.listen(options.heldPort);
  else server.listen(options.port, options.host);
  return server;
}

/**
 * One port answering two ways, told apart by the first byte a caller sends.
 * HTTPS goes to the page from anywhere. Plain HTTP is answered only from this
 * machine, which is what `npx chloe agent` and `npx chloe link` call, and from
 * anywhere else is sent on to the same address over HTTPS.
 */
function bothWays(port: PortHolder, handle: (request: IncomingMessage, response: ServerResponse) => Promise<void>, certificate: Certificate): PortHolder {
  const secure = createSecureServer({ key: certificate.key, cert: certificate.cert }, handle);
  const plain = createServer(handle);
  const elsewhere = createServer((request, response) => {
    response.writeHead(301, { location: `https://${request.headers.host ?? "localhost"}${request.url ?? "/"}` }).end();
  });
  port.on("connection", (socket: Socket) => {
    const gone = () => socket.destroy();
    socket.on("error", gone);
    socket.once("readable", () => {
      const first = socket.read(1) as Buffer | null;
      if (!first) return gone();
      socket.unshift(first);
      socket.off("error", gone);
      const loopback = /^(127\.|::1$|::ffff:127\.)/.test(socket.remoteAddress ?? "");
      (first[0] === 0x16 ? secure : loopback ? plain : elsewhere).emit("connection", socket);
    });
  });
  return port;
}

/**
 * Holds the port before anything else starts, so a second copy started by
 * mistake stops here: before it closes the runs it would take for cut off by
 * a crash, and before its clock and channels run beside the first copy's.
 * Hand what it returns to `serve` as `heldPort`.
 */
export function claimPort(host: string, port: number): Promise<PortHolder> {
  return new Promise((done, fail) => {
    const holder = createPortHolder();
    holder.once("error", (error: NodeJS.ErrnoException) => {
      if (error.code !== "EADDRINUSE") return fail(error);
      fail(new Error(`Port ${port} on ${host} is taken, most likely by chloe already running. This copy stops here and touches nothing. To run a second one, give it another serve.port.`));
    });
    holder.listen(port, host, () => done(holder));
  });
}

/**
 * A memory file, for the frame it is shown in: `/memory/<pass>/<path>`.
 *
 * The pass says whose memory and that it is still good, and it is the only
 * thing that does: no cookie is looked at. That is deliberate, because the
 * document is sandboxed and its own requests carry no cookie anyway.
 *
 * The headers are the security of the whole viewer, so each earns its line:
 *
 *   sandbox allow-scripts   the file runs its own script, in an origin of its
 *                           own. It cannot touch the page around it, and it
 *                           cannot call the API as the person signed in, even
 *                           opened on its own in a tab. Without this, a note an
 *                           agent wrote from somebody's email could make a
 *                           token and walk off with the account.
 *   allow-popups...         so a link in a note still opens.
 *   connect-src 'none'      no fetch, no XHR, no socket: a script can read the
 *                           pass in its own address, but cannot send it
 *                           anywhere.
 *   img-src, style-src...   what the notes actually use, and only from here,
 *                           so an image cannot be a way out either.
 *   frame-ancestors 'self'  only this site may frame it.
 *
 * A PDF gets the last line alone. A browser will not start its PDF viewer in a
 * sandboxed document, and the rest is about a page's own script, which a PDF
 * does not have here: nosniff keeps application/pdf from being read as HTML,
 * and the viewer runs apart from this site. The type is read off the same
 * answer the header goes on, so an HTML file can never lose its sandbox.
 */
async function framed(request: IncomingMessage, response: ServerResponse, url: URL, context: Context): Promise<void> {
  const [, , raw = "", ...rest] = url.pathname.split("/");
  const pass = decodeURIComponent(raw);
  const whose = checkPass(pass, from(request));
  const refuse = (status: number, text: string): void =>
    void response.writeHead(status, { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" }).end(text);
  if (!whose) return refuse(403, "This pass has run out. Open the file again.");
  const agent = context.agents().get(whose);
  if (!agent) return refuse(404, "Not here.");

  const path = rest.map(decodeURIComponent).join("/");
  const found = await memoryRaw(agent, path, from(request), `/memory/${raw}`);
  if (!found) return refuse(404, "Not here.");

  const here = `${overHttps(request) ? "https" : "http"}://${request.headers.host ?? "localhost"}`;
  // 'self' and the site's own origin both, because what 'self' means for a
  // sandboxed document is the one thing browsers have not always agreed on.
  const own = `'self' ${here}`;
  response.writeHead(200, {
    "content-type": found.type,
    "cache-control": "no-store",
    "x-content-type-options": "nosniff",
    "x-robots-tag": "noindex, nofollow, noarchive",
    "referrer-policy": "no-referrer",
    "content-security-policy": found.type === "application/pdf" ? "frame-ancestors 'self'" : [
      "sandbox allow-scripts allow-popups allow-popups-to-escape-sandbox",
      `default-src ${own}`,
      `script-src ${own} 'unsafe-inline' https://cdnjs.cloudflare.com`,
      `style-src ${own} 'unsafe-inline' https://fonts.googleapis.com`,
      `font-src ${own} https://fonts.gstatic.com`,
      `img-src ${own} data:`,
      "connect-src 'none'",
      "form-action 'none'",
      "base-uri 'none'",
      "object-src 'none'",
      "frame-ancestors 'self'",
    ].join("; "),
  });
  response.end(found.body);
}

/**
 * One API call: find the route, work out whether this caller may have it, and
 * hand it over. The whole of the authorisation is here, so there is one place
 * to read rather than one check per handler.
 */
async function api(
  request: IncomingMessage,
  response: ServerResponse,
  path: string,
  url: URL,
  context: Context,
): Promise<void> {
  if (request.method === "OPTIONS") return preflight(request, response, path, context);

  const found = match(request.method ?? "GET", path);
  if (!found) throw new NotFound(`No route for ${request.method} ${path}. GET /api lists them.`);
  const { route, params } = found;

  // A page on another site: only one the route names, and the browser is told so.
  const origin = request.headers.origin;
  if (route.origins && origin) {
    if (!route.origins({ params, context }).includes(origin)) return json(response, { error: "A page on this site may not call this." }, 403);
    response.setHeader("access-control-allow-origin", origin);
    response.setHeader("vary", "origin");
  }

  const who = caller(request);
  if (!route.open) {
    if (!who) return json(response, { error: "Sign in first." }, 401);
    if (who.kind === "token" && !route.token) {
      return json(response, { error: "A token cannot do that. That one is the account's." }, 403);
    }
    if (who.kind === "token" && who.token.agent && route.path !== "/api/mcp" && params.id !== who.token.agent) {
      return json(response, { error: `This token is for ${who.token.agent}, and reaches nothing else.` }, 403);
    }
    if (who.kind === "token" && route.needsApiChannel && !onTheApi(context.agent(params.id))) {
      return json(
        response,
        { error: `${params.id} has no api channel, so a token cannot reach it. Bind one to open it.` },
        403,
      );
    }
    if (who.kind === "member") {
      const refused = refusedMember(route, params, who.given);
      if (refused) return json(response, { error: refused }, 403);
    }
    // The owner viewing as somebody reads what they may read, and nothing else:
    // no write, so no turn and no tool, and none of their answers still to
    // collect. What is read is written down first, and not served if it cannot be.
    if (who.kind === "member" && who.viewing) {
      if (request.method !== "GET" || route.path.endsWith("/chat/answers/:answer")) {
        return json(response, { error: `You are viewing as ${who.name || who.email}, which changes nothing.` }, 403);
      }
      try {
        recordView(who.email, path);
      } catch {
        return json(response, { error: "That could not be recorded, so it is not shown." }, 503);
      }
    }
  }

  await route.handle({ request, response, url, params, context, who });
}

/**
 * A browser asking, before it calls a route from a page on another site,
 * whether it may: yes for a site the route names, and a bare 403 otherwise.
 */
function preflight(request: IncomingMessage, response: ServerResponse, path: string, context: Context): void {
  const found = (["GET", "POST"] as const).map((method) => match(method, path)).find((one) => one?.route.origins);
  const origin = request.headers.origin;
  if (!found || !origin || !found.route.origins!({ params: found.params, context }).includes(origin)) {
    return void response.writeHead(403, { vary: "origin" }).end();
  }
  response.writeHead(204, {
    "access-control-allow-origin": origin,
    "access-control-allow-methods": "GET, POST",
    "access-control-allow-headers": ["content-type", ...(found.route.headers ?? [])].join(", "),
    "access-control-max-age": "600",
    vary: "origin",
  });
  response.end();
}

export function json(response: ServerResponse, value: unknown, status = 200): void {
  const text = JSON.stringify(value, null, 2);
  response.writeHead(status, { "content-type": "application/json; charset=utf-8" });
  response.end(text);
}

/**
 * A request's JSON, in the shape the route says it takes, or a 400 saying
 * what did not fit. Capped by bytes, so a bad caller cannot fill memory, and
 * decoded once at the end: decoding chunk by chunk turns a character that
 * straddles two chunks into two replacement marks.
 */
export async function body<Shape extends z.ZodType>(request: IncomingMessage, shape: Shape, most = 1_000_000): Promise<z.infer<Shape>> {
  const text = await new Promise<string>((done, fail) => {
    const chunks: Buffer[] = [];
    let size = 0;
    request.on("data", (chunk: Buffer) => {
      size += chunk.length;
      if (size > most) {
        fail(new BadRequest("Body too large."));
        request.destroy();
        return;
      }
      chunks.push(chunk);
    });
    request.on("end", () => done(Buffer.concat(chunks).toString("utf8")));
    request.on("error", fail);
  });
  let value: unknown;
  try {
    value = text ? JSON.parse(text) : {};
  } catch {
    throw new BadRequest("Body is not valid JSON.");
  }
  const checked = shape.safeParse(value);
  if (!checked.success) {
    throw new BadRequest(checked.error.issues.map((i) => `${i.path.join(".") || "body"} ${i.message}`).join("; "));
  }
  return checked.data;
}

// Where a route author is already looking, so throwing one does not need a
// second import.
export { BadRequest, NotFound };
