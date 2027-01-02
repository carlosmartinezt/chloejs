// What a connection is: an outside account chloe works through, like Google or
// Resend. Each one chloe ships is in its plugin's folder, with its tools, its
// services and a `connection.ts` saying what it needs.
//
// A tool that works through one names it as its `needs`, and the runtime learns
// the rest from the connection and never by name: the setup page asks it what is
// missing, and a sign-in is the runtime's to run, never the model's. When a
// tool throws `NeedsSignIn`, the turn stops, the runtime starts the connection's
// sign-in and sends its words and link as written, and the answer the person
// sends back is caught by `receive()` before any model sees it. A connection in
// an agent's own folder is the same shape and needs nothing from the runtime.
//
// **Governance: who signs in.** A connection is either `"per-user"` (each
// person signs in to their own account, from a chat or the dashboard, kept in
// `signInFolder()`) or `"shared"` (the admin signs in or sets a key once for
// everyone). A connection with `signIn` defaults to `"per-user"`; one on a
// key defaults to `"shared"`.

import { join } from "node:path";

import { STATE } from "#chloe/core/paths";
import { personAsking } from "#chloe/core/person";
import type { Tools } from "#chloe/model/tool";

/**
 * Who authenticates a connection:
 * - `"shared"`: the admin authenticates once for all users.
 * - `"per-user"`: each user authenticates themselves (from chat or dashboard).
 */
export type ConnectionAuth = "shared" | "per-user";

/** Resolves a connection's governance mode. Connections with `signIn` default to `"per-user"`, others to `"shared"`. */
export function authModeOf(connection: Pick<Connection, "auth" | "signIn">): ConnectionAuth {
  if (typeof connection.auth === "function") return connection.auth();
  if (connection.auth) return connection.auth;
  return connection.signIn ? "per-user" : "shared";
}

/**
 * Whose credentials a connection should use right now: `undefined` (the owner/admin)
 * when the connection is `"shared"`, otherwise whoever is asking (`personAsking()`).
 */
export function actingPerson(auth?: ConnectionAuth, person = personAsking()): string | undefined {
  return auth === "shared" ? undefined : person;
}

/**
 * The folder a connection keeps its sign-in in, for whoever is asking: `name`
 * inside the state folder for the owner (or any `"shared"` connection), and a
 * folder of their own under its `people/` for anybody else on a `"per-user"`
 * connection. Keep everything a person signed in to there, and nothing of
 * theirs anywhere else. Not made here.
 */
export function signInFolder(name: string, person = personAsking(), auth?: ConnectionAuth): string {
  const who = actingPerson(auth, person);
  if (!who) return join(STATE, name);
  const safe = who.toLowerCase().replace(/[^a-z0-9@._-]/g, "_").replace(/^\./, "_");
  return join(STATE, name, "people", safe);
}

/**
 * How a person signs in to a connection from a chat. chloe runs these three
 * functions itself. The model never starts a sign-in, never sees the link and
 * never sees the answer, because a model asked to copy a long link changes it.
 */
export interface SignIn {
  /**
   * Starts a sign-in for whoever is asking (`personAsking()`, and keep it in
   * `signInFolder()`) and returns what to send the person: `say` is the words,
   * and `link` is the address they open. chloe sends the link exactly as you
   * return it, after `say`, behind the words "Open the sign-in page", so
   * `say` should not print the address again.
   *
   * Leave out `link` when there is nothing to open yet (for example, the
   * account has no app set up). Then put the steps to follow in `say`.
   *
   * `code` is for a sign-in where the person types a code on the page the
   * link opens (Microsoft's and GitHub's device sign-in). The dashboard opens
   * the link and shows the code on its own, with its own words, so put the
   * code in `say` as well for a chat.
   */
  start(): Promise<{ say: string; link?: string; code?: string }>;
  /**
   * Returns `true` if a chat message is the answer to a sign-in that is
   * waiting, such as a pasted code. chloe checks every message with it, so keep
   * it fast: read files, nothing slower. Be strict: a message it returns `true`
   * for never reaches the model.
   */
  answers(text: string): boolean;
  /**
   * Finishes the sign-in with that answer and returns what to tell the person.
   * When it fails, throw an error whose message tells the person what to do.
   */
  finish(text: string): Promise<string>;
}

/**
 * An outside account or service that a tool works through, such as Google.
 *
 * A tool names its connection in its `needs` field. chloe then asks the
 * connection what is missing, shows that on the dashboard, and runs its
 * sign-in when the tool throws `NeedsSignIn`.
 */
export interface Connection {
  /** The connection's name, as shown on the dashboard, such as `"google"`. `NeedsSignIn` uses the same name. Required. */
  name: string;
  /** What the connection is for, in one line, shown on the dashboard. Required. */
  does: string;
  /**
   * The settings it reads, as paths such as `"connections.resend.api_key"`.
   * Shown on the dashboard. Never put the values here. Required (can be empty).
   */
  settings: string[];
  /** How a person signs in from a chat. Leave it out if they cannot sign in from a chat. */
  signIn?: SignIn;
  /**
   * Governance mode: `"shared"` (admin authenticates for all users) or `"per-user"`
   * (each user authenticates themselves). May be a function when read from live settings.
   * Defaults to `"per-user"` if `signIn` is present, otherwise `"shared"`.
   */
  auth?: ConnectionAuth | (() => ConnectionAuth);
  /**
   * Returns what is still missing before the connection works, one short
   * line each. Returns an empty list when it is ready. Shown on the dashboard
   * and printed when chloe starts.
   */
  missing(): Promise<string[]>;
}

/**
 * A connection an agent lists in its `connections`, which brings tools of its
 * own as the agent loads, like a service's MCP server (`mcpConnection`).
 */
export interface ToolConnection extends Connection {
  /** Asks the service for its tools and returns them, named for the model. chloe calls this when the agent loads. */
  tools(): Promise<Tools>;
}

/**
 * Throw this from a connection's code when signing in would fix the error: no
 * one has signed in, the sign-in expired or was taken back, or it does not
 * allow this action.
 *
 * When a tool throws it during a chat, the model's reply stops, and chloe
 * starts the connection's sign-in and sends the link to the person. So write
 * the message for a person, not for the model. In a job, with no one to
 * answer, the run fails with the message.
 */
export class NeedsSignIn extends Error {
  /** The `name` of the connection to sign in to. */
  readonly connection: string;
  constructor(connection: string, message: string) {
    super(message);
    this.name = "NeedsSignIn";
    this.connection = connection;
  }
}
