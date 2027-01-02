import { useEffect, useState } from "react";

import { api, missing } from "../lib/api.ts";
import { nameOf } from "../lib/format.ts";
import type { AgentAbility, AgentTool } from "../lib/types.ts";
import { Options } from "./components/Options.tsx";
import { Each, Switch } from "./components/ToolList.tsx";

/**
 * Built-in capabilities (memory, scripts, folders, web, self-improvement),
 * custom tools declared in `agent.ts`, and always-on tools. External
 * authenticated integrations live under Connections.
 */
export function Abilities({ agent }: { agent: string }) {
  const [tools, setTools] = useState<AgentTool[] | null>(null);
  const [abilities, setAbilities] = useState<AgentAbility[]>([]);
  const [trouble, setTrouble] = useState("");
  const [busy, setBusy] = useState("");

  useEffect(() => {
    let stale = false;
    setTools(null);
    setTrouble("");
    api.agentTools(agent).then(
      (all) => !stale && setTools(all),
      (error: Error) => !stale && setTrouble(missing(error, "abilities")),
    );
    api.abilities(agent).then(
      (all) => !stale && setAbilities(all),
      () => !stale && setAbilities([]),
    );
    return () => void (stale = true);
  }, [agent]);

  const flip = async (key: string, save: () => Promise<{ abilities: AgentAbility[]; tools: AgentTool[] }>) => {
    setBusy(key);
    setTrouble("");
    try {
      const now = await save();
      setAbilities(now.abilities);
      setTools(now.tools);
    } catch (error) {
      setTrouble((error as Error).message);
    } finally {
      setBusy("");
    }
  };

  const flipAbility = (ability: AgentAbility, on: boolean) => flip(ability.name, () => api.setAbility(agent, { name: ability.name, on }));
  const fillIn = (ability: AgentAbility, set: Record<string, unknown>) => flip(ability.name, () => api.setAbility(agent, { name: ability.name, set }));

  const flipTool = async (tool: AgentTool) => {
    setBusy(tool.name);
    setTrouble("");
    try {
      setTools((await api.setTool(agent, tool.name, !tool.on)).tools);
    } catch (error) {
      setTrouble((error as Error).message);
    } finally {
      setBusy("");
    }
  };

  const from = (source?: string) => (tools ?? []).filter((tool) => tool.from === source);
  const builtInAbilities = abilities.filter((one) => !one.needs);
  const customTools = from(undefined);
  const extraSources = [
    ...new Set(
      (tools ?? [])
        .map((tool) => tool.from)
        .filter((one): one is string => !!one && one !== "always" && !one.startsWith("abilities.") && !one.startsWith("connection ")),
    ),
  ].sort();

  return (
    <>
      <div className="head">
        <h1>Abilities</h1>
      </div>
      <p className="empty">
        Built-in capabilities and custom tools for {nameOf(agent)}. A switch changes <code>agent.ts</code> and reloads the agent.
        External accounts and integrations are under Connections.
      </p>
      {trouble && <p className="empty frame bad">{trouble}</p>}
      {tools === null && !trouble && <p className="dim">Loading</p>}

      {tools && (
        <>
          <h2>Built-in capabilities</h2>
          <ul className="ways tools">
            {builtInAbilities.map((ability) => {
              const gear = from(`abilities.${ability.name}`);
              const lit = ability.on && !(gear.length > 0 && gear.every((tool) => !tool.on));
              return (
                <li key={ability.name} className={lit ? "" : "off"}>
                  <span className="line">
                    <b>{ability.label}</b>
                    <Switch on={lit} saving={busy === ability.name} disabled={busy !== ""} flip={() => flipAbility(ability, !lit)} />
                  </span>
                  <span className="does">{ability.does}</span>
                  <Each tools={gear} busy={busy} flip={ability.on ? flipTool : undefined} />
                  {ability.on && ability.fields && <Options fields={ability.fields} busy={busy !== ""} save={(set) => fillIn(ability, set)} />}
                </li>
              );
            })}
          </ul>

          {(customTools.length > 0 || extraSources.length > 0) && (
            <>
              <h2>Custom tools</h2>
              <ul className="ways tools">
                {customTools.length > 0 && (
                  <li>
                    <span className="line">
                      <b>Declared in agent.ts</b>
                    </span>
                    <Each tools={customTools} busy={busy} flip={flipTool} />
                  </li>
                )}
                {extraSources.map((source) => (
                  <li key={source}>
                    <span className="line">
                      <b>{source}</b>
                    </span>
                    <Each tools={from(source)} busy={busy} flip={flipTool} />
                  </li>
                ))}
              </ul>
            </>
          )}

          <h2>Always on</h2>
          <p className="empty">
            Every agent has these, with nothing to switch: reading its own files and skills and, when you are the one
            writing to it, its runs and the guides, and trying a job. None changes anything.
          </p>
          <ul className="ways tools">
            <li>
              <Each tools={from("always")} busy={busy} />
            </li>
          </ul>
        </>
      )}
    </>
  );
}
