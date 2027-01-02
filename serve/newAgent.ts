// A new agent, made from the page: its files written and its line added to
// chloe.config.ts. No model is asked anything: the same request makes the same
// agent. The record of it is the config, as for any agent: its line in `agents`.
import { existsSync } from "node:fs";
import { mkdir, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";

import { ROOT } from "#chloe/core/paths";
import { AGENT_ID, newAgentFiles } from "#chloe/load/newAgent";
import { addAgentIn, configText, removeAgentIn, saveConfig } from "./config.ts";
import { BadRequest } from "./errors.ts";

/** The ids being made now, so two requests for one id do not both make it. */
const making = new Set<string>();

/**
 * Makes an agent with that id in `agents/` and lists it in chloe.config.ts.
 * `taken` is every id this copy already shows. Refused when the id is not one
 * or is taken.
 */
export async function makeAgent(given: { id: string; name?: string; model?: string }, taken: string[]): Promise<void> {
  const { id } = given;
  const name = given.name?.trim() || undefined;
  const model = given.model?.trim() || undefined;
  if (!AGENT_ID.test(id)) throw new BadRequest("An id is lower case letters, digits and dashes, starting with a letter, like \"inbox\".");
  if (taken.includes(id) || making.has(id)) throw new BadRequest(`There is already an agent called ${id}.`);
  making.add(id);
  try {
    const folder = join(ROOT, "agents", id);
    if (existsSync(folder)) throw new BadRequest(`agents/${id} is already there. Pick another id, or list that folder in chloe.config.ts.`);
    const text = addAgentIn(await configText(), id, `./agents/${id}/agent.ts`);
    await mkdir(folder, { recursive: true });
    try {
      for (const [file, body] of Object.entries(newAgentFiles({ id, name, model }))) await writeFile(join(folder, file), body);
      await saveConfig(text);
    } catch (error) {
      await rm(folder, { recursive: true, force: true });
      throw error;
    }
  } finally {
    making.delete(id);
  }
}

/**
 * Removes an agent from `chloe.config.ts` and deletes its `agents/<id>/` folder.
 * Refuses if the agent is not a valid id or if saving the updated config fails.
 */
export async function deleteAgent(id: string): Promise<void> {
  if (!AGENT_ID.test(id)) throw new BadRequest(`Invalid agent id "${id}".`);
  const text = removeAgentIn(await configText(), id);
  await saveConfig(text);
  const folder = join(ROOT, "agents", id);
  if (existsSync(folder)) {
    await rm(folder, { recursive: true, force: true });
  }
}
