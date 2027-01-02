import { useEffect, useState } from "react";
import {
  siAnthropic,
  siClaude,
  siCloudflare,
  siFigma,
  siGithub,
  siGmail,
  siGoogle,
  siGooglecalendar,
  siGoogledrive,
  siLinear,
  siNotion,
  siStripe,
  siVercel,
} from "simple-icons";

import { api, missing } from "../lib/api.ts";
import { nameOf } from "../lib/format.ts";
import type { AgentAbility, AgentTool, Way } from "../lib/types.ts";
import { PANELS } from "../plugins.ts";
import * as Icons from "./components/Icons.tsx";
import { Options } from "./components/Options.tsx";
import { SignIn } from "./components/SignIn.tsx";
import { Each, Switch } from "./components/ToolList.tsx";

interface BrandMark {
  path: string;
  hex: string;
}

const BRANDS: Record<string, BrandMark> = {
  googleMail: siGmail,
  gmail: siGmail,
  googleCalendar: siGooglecalendar,
  googleDrive: siGoogledrive,
  google: siGoogle,
  github: siGithub,
  notion: siNotion,
  linear: siLinear,
  cloudflare: siCloudflare,
  figma: siFigma,
  stripe: siStripe,
  vercel: siVercel,
  anthropic: siAnthropic,
  claude: siClaude,
};

function ConnectionIcon({ id, name }: { id: string; name: string }) {
  const key = Object.keys(BRANDS).find(
    (k) => k.toLowerCase() === id.toLowerCase() || name.toLowerCase().includes(k.toLowerCase()),
  );
  const mark = key ? BRANDS[key] : undefined;
  return (
    <span className="conn-icon" aria-hidden="true">
      {mark ? (
        <svg viewBox="0 0 24 24" fill={`#${mark.hex}`}>
          <path d={mark.path} />
        </svg>
      ) : (
        <Icons.Out />
      )}
    </span>
  );
}

interface CardItem {
  id: string;
  title: string;
  does: string;
  /** Underlying connection (`Way`), if present. */
  way?: Way;
  /** Underlying external ability (e.g. `googleMail`, `resend`), if present. */
  ability?: AgentAbility;
  /** Source key for `tools` belonging to this card. */
  toolSource?: string;
  /** Whether this card is active/enabled. */
  connected: boolean;
  /** Whether auth/setup is ready (true/false) or not applicable (null). */
  ready: boolean | null;
  /** Governance mode when applicable. */
  auth?: "shared" | "per-user";
  /** Whether this is an MCP server connection. */
  isMcp?: boolean;
  /** Connection name for setup panels / sign-in. */
  connectionName?: string;
}

/**
 * Replit-style Connections page: a grid of cards for external integrations,
 * authenticated accounts, and MCP servers. Clicking any card opens a modal
 * popup for auth/governance, configuration, and tool toggles.
 */
export function Connections({ agent }: { agent: string }) {
  const [ways, setWays] = useState<Way[] | null>(null);
  const [abilities, setAbilities] = useState<AgentAbility[]>([]);
  const [tools, setTools] = useState<AgentTool[] | null>(null);
  const [trouble, setTrouble] = useState("");
  const [busy, setBusy] = useState("");
  const [asked, setAsked] = useState(0);
  const [tab, setTab] = useState<"all" | "connected">("all");
  const [hunt, setHunt] = useState("");
  const [selectedId, setSelectedId] = useState<string | null>(null);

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
    setSelectedId(null);
    setHunt("");
  }, [agent]);

  useEffect(() => {
    if (!selectedId) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setSelectedId(null);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [selectedId]);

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
  const wayByName = new Map((ways ?? []).map((one) => [one.name, one]));
  const externalAbilities = abilities.filter((one) => Boolean(one.needs));
  const coveredConnections = new Set(externalAbilities.map((one) => one.needs!.name));

  // Build unified card list: external integrations + standalone active connections (MCP, custom, model route).
  const cards: CardItem[] = [
    ...externalAbilities.map((ability): CardItem => {
      const connName = ability.needs!.name;
      const way = wayByName.get(connName);
      const gear = from(`abilities.${ability.name}`);
      const lit = ability.on && !(gear.length > 0 && gear.every((tool) => !tool.on));
      const ready = ability.needs!.missing.length === 0;
      return {
        id: `ability:${ability.name}`,
        title: ability.label,
        does: ability.does,
        way,
        ability,
        toolSource: `abilities.${ability.name}`,
        connected: lit,
        ready,
        auth: way?.auth,
        connectionName: connName,
      };
    }),
    ...(ways ?? [])
      .filter((way) => !coveredConnections.has(way.name))
      .map((way): CardItem => {
        const isMcp = from(`connection ${way.name}`).length > 0 || way.does.includes("publishes for models");
        return {
          id: `way:${way.name}`,
          title: way.name,
          does: way.does,
          way,
          toolSource: `connection ${way.name}`,
          connected: true,
          ready: way.ready,
          auth: way.auth,
          isMcp,
          connectionName: way.name,
        };
      }),
  ];

  // Connected cards always appear first, with ready ones ahead of those still needing setup.
  cards.sort((a, b) => {
    if (a.connected !== b.connected) return a.connected ? -1 : 1;
    const rank = (r: boolean | null) => (r === true ? 0 : r === null ? 1 : 2);
    return rank(a.ready) - rank(b.ready);
  });

  const query = hunt.trim().toLowerCase();
  const visible = cards.filter((card) => {
    if (tab === "connected" && !card.connected) return false;
    if (!query) return true;
    return `${card.title} ${card.does} ${card.connectionName ?? ""}`.toLowerCase().includes(query);
  });

  const active = selectedId ? cards.find((one) => one.id === selectedId) ?? null : null;

  const ctaFor = (card: CardItem): { label: string; dot?: "ok" | "warn" } => {
    if (card.ability && !card.connected) return { label: "+ Enable" };
    if (card.ready === false) return { label: card.way?.signIn || card.connectionName === "google" ? "Log in" : "Configure", dot: "warn" };
    if (card.ready === true) return { label: "Connected", dot: "ok" };
    return { label: "Configure" };
  };

  return (
    <>
      <div className="head">
        <h1>Connections</h1>
      </div>
      <p className="empty">
        External accounts, auth governance, and integrations for {nameOf(agent)}. Click a card to connect or configure.
      </p>

      <div className="conn-toolbar">
        <div className="conn-tabs" role="tablist" aria-label="Filter connections">
          <button
            type="button"
            role="tab"
            aria-selected={tab === "all"}
            className={`conn-tab${tab === "all" ? " active" : ""}`}
            onClick={() => setTab("all")}
          >
            All connections
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === "connected"}
            className={`conn-tab${tab === "connected" ? " active" : ""}`}
            onClick={() => setTab("connected")}
          >
            Connected
          </button>
        </div>
        <input
          className="conn-search"
          type="search"
          value={hunt}
          placeholder="Search connections"
          onChange={(event) => setHunt(event.target.value)}
        />
      </div>

      {trouble && <p className="empty frame bad">{trouble}</p>}
      {ways === null && !trouble && <p className="dim">Loading</p>}

      {ways !== null && visible.length === 0 && (
        <p className="empty frame">
          {tab === "connected"
            ? "No connected integrations yet. Switch to All connections to enable one."
            : "No connections match that search."}
        </p>
      )}

      {visible.length > 0 && (
        <div className="conn-grid">
          {visible.map((card) => {
            const cta = ctaFor(card);
            return (
              <button
                key={card.id}
                type="button"
                className="conn-card"
                onClick={() => setSelectedId(card.id)}
              >
                <div className="conn-card-top">
                  <ConnectionIcon id={card.ability?.name ?? card.connectionName ?? card.title} name={card.title} />
                  <div className="conn-card-meta">
                    <div className="conn-card-title">
                      <span className="conn-card-name">{card.title}</span>
                    </div>
                    <div className="conn-badges">
                      {card.isMcp && <span className="conn-badge mcp">MCP</span>}
                      {card.auth && (
                        <span className="conn-badge">{card.auth === "shared" ? "Shared" : "Per-user"}</span>
                      )}
                    </div>
                  </div>
                </div>
                <span className="conn-card-desc">{card.does}</span>
                <span className="conn-card-cta">
                  {cta.dot && <span className={`conn-dot conn-dot-${cta.dot}`} />}
                  <span>{cta.label}</span>
                </span>
              </button>
            );
          })}
        </div>
      )}

      {active && (
        <div
          className="modal-backdrop"
          role="presentation"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) setSelectedId(null);
          }}
        >
          <div className="modal conn-modal" role="dialog" aria-modal="true" aria-label={active.title}>
            <div className="skill-modal-head">
              <div className="skill-modal-title">
                <div className="skill-modal-title-row">
                  <ConnectionIcon
                    id={active.ability?.name ?? active.connectionName ?? active.title}
                    name={active.title}
                  />
                  <h2>{active.title}</h2>
                  {active.isMcp && <span className="conn-badge mcp">MCP</span>}
                  {active.auth && (
                    <span className="conn-badge">
                      {active.auth === "shared" ? "Shared (admin)" : "Per-user"}
                    </span>
                  )}
                </div>
              </div>
              <div className="skill-modal-controls">
                {active.ability && (
                  <Switch
                    on={active.connected}
                    saving={busy === active.ability.name}
                    disabled={busy !== ""}
                    flip={() => flipAbility(active.ability!, !active.connected)}
                  />
                )}
                <button
                  type="button"
                  className="close"
                  aria-label="Close"
                  onClick={() => setSelectedId(null)}
                >
                  <Icons.Close />
                </button>
              </div>
            </div>

            <div className="conn-modal-body">
              <p className="skill-modal-desc" style={{ margin: 0 }}>
                {active.does}
              </p>

              {(() => {
                const connName = active.connectionName;
                const Panel = connName ? PANELS[connName] : undefined;
                const missingLines = active.way?.missing ?? active.ability?.needs?.missing ?? [];
                const showMissing = active.ready === false && missingLines.length > 0 && !Panel;
                const showSignIn = !Panel && Boolean(active.way?.signIn && connName);

                if (!Panel && !showSignIn && !showMissing && !active.way?.needs) return null;
                return (
                  <div className="conn-modal-section">
                    <h3>Authentication &amp; governance</h3>
                    {showMissing &&
                      missingLines.map((line) => (
                        <p key={line} className="empty bad" style={{ margin: 0 }}>
                          {line}
                        </p>
                      ))}
                    {!showMissing && active.ready === false && active.way?.needs && (
                      <p className="dim" style={{ margin: 0 }}>
                        Needs <code>{active.way.needs}</code> in <code>chloe.config.ts</code>.
                      </p>
                    )}
                    {Panel ? (
                      <Panel onAgent done={() => setAsked((n) => n + 1)} />
                    ) : showSignIn && connName ? (
                      <SignIn
                        agent={agent}
                        name={connName}
                        again={active.ready === true}
                        done={() => setAsked((n) => n + 1)}
                      />
                    ) : null}
                  </div>
                );
              })()}

              {active.ability && active.connected && active.ability.fields && (
                <div className="conn-modal-section">
                  <h3>Scope &amp; options</h3>
                  <Options
                    fields={active.ability.fields}
                    busy={busy !== ""}
                    save={(set) => fillIn(active.ability!, set)}
                  />
                </div>
              )}

              {active.toolSource && from(active.toolSource).length > 0 && (
                <div className="conn-modal-section">
                  <h3>Tools</h3>
                  <div className="ways tools">
                    <Each
                      tools={from(active.toolSource)}
                      busy={busy}
                      flip={active.ability ? (active.ability.on ? flipTool : undefined) : flipTool}
                    />
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </>
  );
}
