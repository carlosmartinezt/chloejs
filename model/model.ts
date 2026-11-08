// Asking a model, by one of its routes.
//
// A model is a string like "anthropic/claude-sonnet-5": a provider, then the
// model's name. Which route it goes by is `routeFor()` below, unless the
// string ends in one, "openai/gpt-5.5 via gateway":
//
//   a plugin's  a program on this box, on its own subscription, like the
//             Claude Code CLI ("claude"). Each is a `ModelRoute`.
//   direct    the provider's own API, on its key in model.keys, charged per
//             call. An AI SDK model an agent's file gave, like
//             anthropic("claude-opus-5-5"), always goes this way, however its
//             package was set up, whatever preferredRoute says.
//   gateway   the Vercel AI Gateway over HTTP, any model, on a key, charged per
//             call. Any gateway that speaks the chat-completions shape works by
//             setting model.gatewayUrl.
//
// The last two go through the AI SDK, in key.ts.
//
// A program is the only way to spend a subscription: it authorises the
// program, and there is no key to put in a header. Everything above this file is the
// same either way, which is the reason ask() is the only seam.

import { accessSync, constants } from "node:fs";
import { delimiter, join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";

import type { Agent } from "#chloe/load/load";
import { ROUTES, settings } from "#chloe/core/settings";

import { PLUGINS } from "#chloe/plugins/index";
import { anyOwnKey, anySdkModel, fetchingPrices, learnPrices, ownKey, sdkModel, spelling, viaKey } from "./key.ts";

export type { Route } from "#chloe/core/settings";
import type { Route } from "#chloe/core/settings";

/**
 * A way to reach a model through a program on this box, on that program's own
 * subscription. A plugin brings it in `modelRoutes`.
 */
export interface ModelRoute {
  /** Its name in `model.preferredRoute` and after "via", like "claude". */
  name: Route;
  /** What the startup line calls it, like "Claude, on a subscription". */
  says: string;
  /** Whether it spends a plan whose terms may not cover agents running on their own, which the startup line says when it is first. */
  subscription?: boolean;
  /** Whether it can run this provider's models at all. */
  carries(provider: string): boolean;
  /** The models it said it runs when last asked, or none: then it runs whatever its provider has by name. */
  listed(): string[];
  /** The small, fast model it hands an easy message, from what it said it runs when last asked, or none. */
  quick?(): string | undefined;
  /**
   * The best model it runs, from what it said it runs when last asked, or
   * none. It is an Anthropic route's opus when it lists one, else the one the
   * gateway's list of prices asks the most for. With none, a call that fell
   * over to this route keeps the model it asked for and changes only the way
   * to it.
   */
  strong?(): string | undefined;
  /** Asks the program again what it runs. Called at startup and each reload, only when the program is here. */
  learn(): Promise<void>;
  /** Asks the model. */
  ask(request: Ask): Promise<Answer>;
  /**
   * How `npx chloe setup` offers it, when its program is here: `what` in the
   * list, then `model` as the default model, or else a pick from what it
   * lists, asked as `question`, with `empty` said when it lists nothing.
   */
  setup?: { what: string; model?: string; question?: string; empty?: string };
}

/** Every route a plugin brings. */
export function modelRoutes(): ModelRoute[] {
  return PLUGINS.flatMap((one) => one.modelRoutes ?? []);
}

/** The plugin's route of this name, if there is one. */
export function modelRoute(route: Route): ModelRoute | undefined {
  return modelRoutes().find((one) => one.name === route);
}

/**
 * A model's name without the route it may end in, and that route:
 * "openai/gpt-5.5 via gateway" is "openai/gpt-5.5" and "gateway".
 */
export function viaOf(model: string): { name: string; via?: Route } {
  const found = model.match(new RegExp(` via (${ROUTES.join("|")})$`));
  return found ? { name: model.slice(0, found.index), via: found[1] as Route } : { name: model };
}

/** The provider in front of a model's name. A name with none is Anthropic's, the way the CLIs write it. */
export function providerOf(model: string): string {
  const at = model.indexOf("/");
  return at < 0 ? "anthropic" : model.slice(0, at);
}

/**
 * Whether a route can run a provider's models at all. The gateway carries any
 * provider, the direct route each provider with a key in `model.keys`, and a
 * plugin's route what it says it does.
 */
function carries(route: Route, provider: string): boolean {
  if (route === "gateway") return true;
  if (route === "direct") return Boolean(ownKey(provider));
  return modelRoute(route)?.carries(provider) ?? false;
}

/**
 * The route a model goes by: "direct" when an agent's file gave it as an AI SDK
 * model, since the code said exactly how. Then the route its name ends in, as
 * "openai/gpt-5.5 via gateway", whether or not that route is set up, so a
 * missing key is said rather than another account charged. Otherwise the first
 * entry in `model.preferredRoute` that can carry that provider and is set up here.
 *
 * Nothing is left when a box has no credential at all, and then it is the
 * gateway, which says a key is missing rather than handing a model name to a CLI
 * that would refuse it for a second reason.
 */
export function routeFor(model: string): Route {
  const { name, via } = viaOf(model);
  if (sdkModel(name)) return "direct";
  if (via) return via;
  const provider = providerOf(name);
  return settings.model.preferredRoute.find((route) => carries(route, provider) && runnable(route)) ?? "gateway";
}

function gatewayKey(): string {
  return settings.model.key;
}

/** The program a plugin's route runs: `model.program.<its name>`, which its plugin gives a default. */
export function programOf(route: ModelRoute): string {
  return (settings.model.program as unknown as Record<string, string | undefined>)[route.name] ?? "";
}

function onPath(program: string): boolean {
  if (program.includes("/")) return can(program);
  return (process.env.PATH ?? "").split(delimiter).some((dir) => dir && can(join(dir, program)));
}

function can(path: string): boolean {
  try {
    accessSync(path, constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

/**
 * Whether this box can send a call down a route: a key for the gateway, at
 * least one in `model.keys` for the direct route, the program for a CLI. An AI
 * SDK model can whatever this says, as far as chloe knows: its package holds
 * the key and says so when it is missing.
 */
export function runnable(route: Route): boolean {
  if (route === "direct") return anyOwnKey();
  if (route === "gateway") return Boolean(gatewayKey());
  const found = modelRoute(route);
  return Boolean(found && onPath(programOf(found)));
}

/** Whether this box can run one model: an AI SDK model always, a name when its route is set up for its provider. */
function canRun(model: string): boolean {
  if (sdkModel(viaOf(model).name)) return true;
  const route = routeFor(model);
  return carries(route, providerOf(model)) && runnable(route);
}

/**
 * The quick model for an agent whose own model is `model`: `model.quickModel`
 * in settings, else the quick model of the route `model` goes by, on that
 * same route, so an easy message is paid for the same way. Nothing when
 * neither names one this box can run, or when it is `model` itself.
 */
export function quickFor(model: string): string | undefined {
  const own = settings.model.quickModel;
  const route = routeFor(model);
  const quick = own || modelRoute(route)?.quick?.();
  if (!quick) return undefined;
  const named = own || !viaOf(model).via ? quick : `${quick} via ${route}`;
  return spelling(viaOf(named).name) !== spelling(viaOf(model).name) && canRun(named) ? named : undefined;
}

/** The gateway's own list, once it has answered. Empty until then, and it is only an offer. */
let fromGateway: string[] = [];

/** A route's own list of models, or nothing for one that has none and runs whatever its provider has. */
function listOf(route: Route): string[] | undefined {
  const list = route === "gateway" ? fromGateway : (modelRoute(route)?.listed() ?? []);
  return list.length ? list : undefined;
}

/**
 * How a route spells one model, or nothing when it does not run it. A route
 * with a list runs only what is on it, matched without the gateway's dot for a
 * dash, "claude-opus-5.5" for "claude-opus-5-5", and in its own spelling,
 * because that is the name it is handed.
 */
function spelledBy(route: Route, model: string): string | undefined {
  const list = listOf(route);
  if (!list) return route !== "gateway" && carries(route, providerOf(model)) ? model : undefined;
  return list.find((one) => spelling(one) === spelling(model));
}

/**
 * The same model on each route set up here besides its own, in
 * `model.preferredRoute`'s order, as "<model> via <route>" in that route's
 * spelling.
 */
function otherRoutes(model: string): Offered[] {
  if (sdkModel(model) || viaOf(model).via) return [];
  const own = routeFor(model);
  return settings.model.preferredRoute.flatMap((route) => {
    const named = route !== own && runnable(route) ? spelledBy(route, model) : undefined;
    return named ? [{ model: `${named} via ${route}`, route }] : [];
  });
}

/**
 * What to offer when nobody wrote a shortlist: everything each route this box has
 * says it can run, once each however many routes spell it. Hundreds, usually,
 * which is why `model.models` exists to cut it down. The direct route has no
 * list of its own, so it offers the gateway's for each provider it has a key for.
 */
function shortlist(): string[] {
  if (settings.model.models.length) return settings.model.models;
  const listed = gatewayKey() ? fromGateway : fromGateway.filter((model) => ownKey(providerOf(model)));
  const all = [...modelRoutes().flatMap((one) => (runnable(one.name) ? one.listed() : [])), ...listed];
  const seen = new Set<string>();
  return all.filter((model) => !seen.has(spelling(model)) && seen.add(spelling(model))).sort();
}

/**
 * Asks each route what it runs, and fetches the gateway's prices.
 *
 * The lists are what people can pick a model from (with `/models` in a chat, or
 * on the dashboard) when `model.models` in settings is empty: each plugin's route is
 * asked, and the gateway at `model.gatewayUrl` with
 * `/chat/completions` at the end changed to `/models`. The prices are used to
 * work out what a call on a provider's own key cost.
 *
 * chloe's server calls this when it starts and each time it reloads the
 * config. Call it yourself only in a script that asks models without the
 * server. It never throws: a route that does not answer offers nothing of its
 * own until the next try.
 */
export async function learnModels(): Promise<void> {
  await Promise.all([...modelRoutes().map((one) => (runnable(one.name) ? one.learn() : undefined)), learnGateway()]);
}

/** A second try at the gateway's list, when the last one failed. */
let retry: NodeJS.Timeout | undefined;

function learnGateway(): Promise<void> {
  const learning = askGateway();
  fetchingPrices(learning);
  return learning;
}

async function askGateway(): Promise<void> {
  const key = gatewayKey();
  if (!key && !anyOwnKey()) fromGateway = [];
  if (!key && !anySdkModel() && !anyOwnKey()) return;
  clearTimeout(retry);
  try {
    const response = await fetch(settings.model.gatewayUrl.replace(/\/chat\/completions\/?$/, "/models"), {
      headers: key ? { authorization: `Bearer ${key}` } : {},
      signal: AbortSignal.timeout(20_000),
    });
    if (!response.ok) throw new Error(`the gateway's list of models answered ${response.status}`);
    const body = (await response.json()) as { data?: { id?: string; pricing?: Record<string, string> }[] };
    learnPrices(body.data ?? []);
    if (!key && !anyOwnKey()) return;
    fromGateway = (body.data ?? []).map((one) => one.id).filter((id): id is string => typeof id === "string" && id.includes("/"));
  } catch {
    // A gateway that cannot be reached is not an error here: it only means the
    // list somebody picks from is shorter, and calls on a provider's own key
    // go unpriced, until it answers. Asked again in a minute.
    retry = setTimeout(() => void learnGateway(), 60_000);
    retry.unref();
  }
}

/** One model somebody may pick, and the route it would go by here. A route other than the one it would take is in its name. */
export interface Offered {
  model: string;
  route: Route;
  /** Set when `model.models` in settings names it: what a chat's menu shows, and all somebody invited may pick. */
  short?: true;
}

/**
 * The models on offer: `model.models` in settings, plus what the agent and its
 * jobs already name, each with its route, and only those this box can run.
 * Each is followed by the same model on every other route set up to run it,
 * named "<model> via <route>". Order is the settings' order, then the agent's.
 */
export function models(agent?: Agent): Offered[] {
  const named = [...shortlist(), ...(agent ? [agent.model, ...agent.jobs.flatMap((job) => (job.model ? [job.model] : []))] : [])];
  const out: Offered[] = [];
  for (const model of named) {
    if (out.some((one) => one.model === model)) continue;
    if (!canRun(model)) continue;
    out.push({ model, route: routeFor(model), ...(settings.model.models.includes(model) && { short: true as const }) });
    for (const other of otherRoutes(model)) if (!out.some((one) => one.model === other.model)) out.push(other);
  }
  return out;
}

/** A file sent to the model with a message, such as a photo or a PDF. */
export interface Attachment {
  /** The file's type, such as `"image/jpeg"` or `"application/pdf"`. Required. */
  mediaType: string;
  /** The file's contents, as base64 text. Required. */
  data: string;
  /** The file's name, if you know it. */
  filename?: string;
}

/** A message in the chat-completions shape, apart from attachments, which each route turns into its own. */
export interface Message {
  role: "system" | "user" | "assistant" | "tool";
  content: string;
  /** On a user message only. */
  attachments?: Attachment[];
  /** On an assistant message: the tools it asked for. */
  tool_calls?: ToolCall[];
  /** On a tool message: which call this answers. */
  tool_call_id?: string;
}

export interface ToolCall {
  id: string;
  type: "function";
  function: { name: string; arguments: string };
}

export interface ToolSpec {
  name: string;
  description: string;
  parameters: Record<string, unknown>;
}

export interface Answer {
  text: string;
  toolCalls: ToolCall[];
  /** What a CLI model wrote after its requests as if they had run. Never acted on. */
  dropped?: string;
  /**
   * Dollars: what the route says, or a provider's tokens at the gateway's list
   * price. Left out when neither is known, which is not the same as free: a
   * `budget` or a dollar limit cannot be kept on an answer with no price.
   */
  cost?: number;
  tokensIn: number;
  tokensOut: number;
  /** The effort the route asked the model for. Left out when none was asked or the route cannot say one. */
  effort?: Effort;
  /** Set when the call did not stay where it was asked: what went where, and why, in words. */
  moved?: string;
}

/**
 * Thrown when the subscription a model is reached through, such as a Claude
 * plan, has hit its usage limit. Every call fails until the limit resets.
 *
 * The message is written for the person waiting for a reply, and a chat sends
 * it to them as the reply.
 */
export class UsageLimit extends Error {}

/**
 * Thrown by a route when a call failed in a way a fresh try might fix: the
 * provider cut the stream, dropped the connection or never wrote. ask() asks
 * again, twice. A refusal in words, a missing credential and a usage limit are
 * not this: they fail the same way every time.
 */
export class TryAgain extends Error {}

/**
 * How hard a model thinks before it answers, in the words every route shares.
 * Less is faster and spends less; the route's own default is left alone when
 * nothing says one.
 */
export const EFFORTS = ["low", "medium", "high", "xhigh"] as const;
export type Effort = (typeof EFFORTS)[number];

export interface Ask {
  /** A model's name. An AI SDK model is named by nameOf() first. */
  model: string;
  /**
   * Best available: when the model's plan is out everywhere this machine can
   * reach it, the call may go to the strongest model of another plan that is
   * set up here. Set from the agent's `best`, or a chat's `best` pick. Without
   * it, a limited call falls over only to another route for the same model.
   */
  best?: boolean;
  /** How hard it thinks. A route with no way to say so leaves it out of its `Answer`. */
  effort?: Effort;
  messages: Message[];
  tools?: ToolSpec[];
  maxOutputTokens?: number;
  signal?: AbortSignal;
  /** Handed the words as they are written, on a route on a key. The CLI routes answer whole and never call it. */
  onText?: (delta: string) => void;
}

/**
 * Asks a model and returns what it said, by whichever route its provider
 * goes. The only seam between a key and a subscription.
 *
 * A call the route marked TryAgain is asked again, twice, a few seconds
 * apart, so one hiccup on the way to the model does not kill the run. The
 * time limit below covers the whole of it, retries and every route tried.
 *
 * A call the plan marked UsageLimit is carried on: first by the same model
 * on each other route set up here, in the order of `model.preferredRoute`,
 * then, when the ask says `best`, by the strongest model of another plan
 * that is set up here. What actually answered is said in the answer's
 * `moved`, never silently.
 */
export async function ask(request: Ask): Promise<Answer> {
  const name = viaOf(request.model);
  const provider = providerOf(name.name);
  const first = routeFor(request.model);
  // The one time limit, here so that every route has it: nothing else stops a
  // program that never answers, and a run waiting on it holds its job.
  const minutes = settings.model.timeLimit;
  const limit = minutes > 0 ? AbortSignal.timeout(minutes * 60_000) : undefined;
  const signal = limit && request.signal ? AbortSignal.any([request.signal, limit]) : (limit ?? request.signal);
  const waits = [2_000, 8_000];

  const through = async (model: string, route: Route): Promise<Answer> => {
    const sent = { ...request, model: viaOf(model).name, signal };
    for (let tried = 0; ; tried++) {
      try {
        const own = modelRoute(route);
        return own ? await own.ask(sent) : await viaKey(sent, route as "direct" | "gateway");
      } catch (error) {
        if (limit?.aborted && !request.signal?.aborted)
          throw new Error(
            `Model call stopped: ${model} on the ${route} route gave no answer within ${minutes} minute${minutes === 1 ? "" : "s"} (model.timeLimit in settings).`,
          );
        if (!(error instanceof TryAgain) || tried >= waits.length || request.signal?.aborted) throw error;
        await sleep(waits[tried]);
      }
    }
  };

  let out: UsageLimit | undefined;
  try {
    return await through(request.model, first);
  } catch (error) {
    if (!(error instanceof UsageLimit) || request.signal?.aborted) throw error;
    out = error;
  }
  const stopped = () =>
    limit?.aborted &&
    !request.signal?.aborted &&
    new Error(`Model call stopped: ${request.model} gave no answer within ${minutes} minutes (model.timeLimit in settings).`);
  // The same model, another way to it.
  for (const route of settings.model.preferredRoute) {
    if (route === first || !carries(route, provider) || !runnable(route)) continue;
    try {
      const answer = await through(request.model, route);
      return { ...answer, moved: `${request.model} went by the ${route} route: the ${first} route was out of its limit.` };
    } catch (error) {
      if (stopped()) throw stopped();
      if (!(error instanceof UsageLimit)) continue;
      out ??= error;
    }
  }
  // Another model, another plan: only what `best` allows, and only a route
  // that says its best.
  if (request.best) {
    for (const route of settings.model.preferredRoute) {
      if (route === first) continue;
      const strongest = modelRoute(route)?.strong?.();
      if (!strongest || !runnable(route) || !canRun(strongest)) continue;
      try {
        const answer = await through(strongest, route);
        return { ...answer, moved: `${request.model} was out everywhere here, so ${strongest} answered on the ${route} route.` };
      } catch (error) {
        if (stopped()) throw stopped();
        if (error instanceof UsageLimit) out ??= error;
      }
    }
  }
  throw out ?? new Error(`Model call stopped: ${request.model} was out of its limit on every route set up.`);
}
