// A model somebody picked on the fly, kept in the database rather than in a
// file: for one chat, for one job, or as what one person's new chats on the
// page start on. The file stays the default and a choice here beats it, so the
// run record shows which model made each run and the choice can be undone from
// a chat or the API.
import { db } from "#chloe/core/db";
import type { Agent, Job } from "#chloe/load/load";
import type { Effort } from "./model.ts";

db.exec(`
  create table if not exists choices (
    agent text not null,
    scope text not null,
    model text not null,
    at    text not null,
    primary key (agent, scope)
  )
`);

// A pick for the whole agent was taken out: an agent runs on the model in its
// own definition, and a pick is a trial for one chat or one routine.
db.prepare("delete from choices where scope = 'agent'").run();
db.prepare("update or ignore choices set scope = 'routine:' || substr(scope, 5) where scope like 'job:%'").run();
db.prepare("delete from choices where scope like 'job:%'").run();

/** The pick for one chat that hands each message to the quick model first, as `auto` on an agent does. */
export const AUTO = "auto";

/**
 * The pick for one chat, or `best: true` on an agent, that keeps the model
 * anyone would reach for: the agent's own, its limit-day stand-in and then
 * another plan's best. Jobs of an agent with `best` take the calls it says,
 * their own model included.
 */
export const BEST = "best";

/** "routine:<id>" for one routine, "chat:<thread>" for one conversation, "person:<email or owner>" for what a person last picked on the page. */
export type Scope = `routine:${string}` | `chat:${string}` | `person:${string}`;

export interface Choice {
  scope: Scope;
  model: string;
  at: string;
}

/** Keeps a choice, or with an empty model takes it back. */
export function choose(agent: string, scope: Scope, model: string): void {
  if (!model) {
    db.prepare("delete from choices where agent = ? and scope = ?").run(agent, scope);
    return;
  }
  db.prepare("insert into choices (agent, scope, model, at) values (?, ?, ?, ?) on conflict (agent, scope) do update set model = excluded.model, at = excluded.at").run(
    agent,
    scope,
    model,
    new Date().toISOString(),
  );
}

/** The model chosen for one scope, or nothing. */
export function chosen(agent: string, scope: Scope): string | undefined {
  const row = db.prepare("select model from choices where agent = ? and scope = ?").get(agent, scope) as { model: string } | undefined;
  return row?.model;
}

/** Every choice kept for an agent: its routines first, then its chats. A person's own is asked for by `chosen`. */
export function choices(agent: string): Choice[] {
  const rows = db.prepare("select scope, model, at from choices where agent = ? and scope not like 'person:%' order by scope").all(agent) as unknown as Choice[];
  const rank = (one: Choice) => (one.scope.startsWith("routine:") ? 0 : 1);
  return rows.sort((a, b) => rank(a) - rank(b) || a.scope.localeCompare(b.scope));
}

/**
 * The model a run goes to. For a routine: what was chosen for that routine,
 * else what the routine names, else what the agent names. Without a routine:
 * what the agent names.
 */
export function modelFor(agent: Agent, job?: Job): string {
  if (!job) return agent.model;
  return chosen(agent.id, `routine:${job.id}`) ?? job.model ?? agent.model;
}

/** How hard the model thinks in a run: the job's own effort, else the agent's, else the model's default. */
export function effortFor(agent: Agent, job?: Job): Effort | undefined {
  return job?.effort ?? agent.effort;
}
