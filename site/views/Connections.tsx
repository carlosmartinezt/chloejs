import { useEffect, useState } from "react";

import { api, missing } from "../lib/api.ts";
import { nameOf } from "../lib/format.ts";
import type { AgentAbility, AgentTool, Way } from "../lib/types.ts";
import { PANELS } from "../plugins.ts";
import { Options } from "./components/Options.tsx";
import { SignIn } from "./components/SignIn.tsx";
import { Each, Switch } from "./components/ToolList.tsx";
import { Ways } from "./components/Ways.tsx";

/**
 * External accounts this agent connects to: auth governance (shared vs
 * per-user), sign-in panels, MCP servers, and the external integrations
 * backed by those connections.
 */
export function Connections({ agent }: { agent: string }) {
  const [ways, setWays] = useState<Way[] | null>(null);
  const [abilities, setAbilities] = useState<AgentAbility[]>([]);
  const [tools, setTools] = useState<AgentTool[] | null>(null);
  const [trouble, setTrouble] = useState("");
  const [busy, setBusy] = useState("");
  const [asked, setAsked] = useState(0);

  useEffect(() => {
    let stale = false;
    setTrouble("");
    api.connections(agent).then(
      (all) => !stale && setWays(all),
      (error: Error) => !stale && setTrouble(missing(error, "connections")),
    );
    api.agentTools(agent).then(
      (all) => !stale && setTools(all),
      () => !stale && setTools([]),
    );
    api.abilities(agent).then(
      (all) => !stale && setAbilities(all),
      () => !stale && setAbilities([]),
    );
    return () => void (stale = true);
  }, [agent, asked]);

  useEffect(() => {
    setWays(null);
    setTools(null);
  }, [agent]);

  const flip = async (key: string, save: () => Promise<{ abilities: AgentAbility[]; tools: AgentTool[] }>) => {
    setBusy(key);
    setTrouble("");
    try {
      const now = await save();
      setAbilities(now.abilities);
      setTools(now.tools);
      setAsked((n) => n + 1);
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
  const externalAbilities = abilities.filter((one) => Boolean(one.needs));

  return (
    <>
      <div className="head">
        <h1>Connections</h1>
      </div>
      <p className="empty">
        External accounts, auth governance, and connected integrations for {nameOf(agent)}.
      </p>
      {trouble && <p className="empty frame bad">{trouble}</p>}

      <Ways
        ways={ways}
        empty={`No active external connections yet. Switch on a connected integration below or add one in agent.ts.`}
        more={(way) => {
          const Panel = PANELS[way.name];
          const connTools = from(`connection ${way.name}`);
          return (
            <>
              {Panel ? (
                <Panel onAgent done={() => setAsked((n) => n + 1)} />
              ) : way.signIn ? (
                <SignIn agent={agent} name={way.name} again={way.ready === true} done={() => setAsked((n) => n + 1)} />
              ) : null}
              {connTools.length > 0 && <Each tools={connTools} busy={busy} flip={flipTool} />}
            </>
          );
        }}
      />

      {externalAbilities.length > 0 && (
        <>
          <h2>Connected integrations</h2>
          <ul className="ways tools">
            {externalAbilities.map((ability) => {
              const gear = from(`abilities.${ability.name}`);
              const lit = ability.on && !(gear.length > 0 && gear.every((tool) => !tool.on));
              return (
                <li key={ability.name} className={lit ? "" : "off"}>
                  <span className="line">
                    <b>{ability.label}</b>
                    <Switch on={lit} saving={busy === ability.name} disabled={busy !== ""} flip={() => flipAbility(ability, !lit)} />
                  </span>
                  <span className="does">{ability.does}</span>
                  {ability.needs && ability.needs.missing.length > 0 && (
                    <span className="needs">
                      Needs {ability.needs.name}: {ability.needs.missing.join(" ")}
                    </span>
                  )}
                  <Each tools={gear} busy={busy} flip={ability.on ? flipTool : undefined} />
                  {ability.on && ability.fields && <Options fields={ability.fields} busy={busy !== ""} save={(set) => fillIn(ability, set)} />}
                </li>
              );
            })}
          </ul>
        </>
      )}
    </>
  );
}
