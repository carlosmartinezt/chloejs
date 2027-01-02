import { useEffect, useState, type FormEvent } from "react";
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

type AuthKind = "oauth" | "token" | "headers" | "none";

interface McpPreset {
  name: string;
  label: string;
  url: string;
  does: string;
  authKind: AuthKind;
  tokenHint?: string;
}

const MCP_PRESETS: McpPreset[] = [
  {
    name: "granola",
    label: "Granola",
    url: "https://mcp.granola.ai/mcp",
    does: "Search and read your Granola meeting notes and transcripts.",
    authKind: "oauth",
  },
  {
    name: "notion",
    label: "Notion",
    url: "https://mcp.notion.com/mcp",
    does: "Search, read, create, and update Notion pages and databases.",
    authKind: "oauth",
  },
  {
    name: "github",
    label: "GitHub",
    url: "https://api.githubcopilot.com/mcp/",
    does: "Read repositories, issues, pull requests, and code on GitHub.",
    authKind: "token",
    tokenHint: "GitHub Personal Access Token (ghp_...)",
  },
  {
    name: "linear",
    label: "Linear",
    url: "https://mcp.linear.app/mcp",
    does: "Search, create, and update Linear issues, projects, and cycles.",
    authKind: "oauth",
  },
  {
    name: "slack",
    label: "Slack",
    url: "https://mcp.slack.com/mcp",
    does: "Search and read Slack channels, threads, and messages.",
    authKind: "token",
    tokenHint: "Slack User or Bot Token (xoxp-... / xoxb-...)",
  },
  {
    name: "figma",
    label: "Figma",
    url: "https://mcp.figma.com/mcp",
    does: "Inspect Figma designs, frames, styles, and components.",
    authKind: "oauth",
  },
  {
    name: "stripe",
    label: "Stripe",
    url: "https://mcp.stripe.com",
    does: "Inspect customers, payments, subscriptions, and invoices in Stripe.",
    authKind: "token",
    tokenHint: "Stripe Restricted API Key (rk_...)",
  },
  {
    name: "cloudflare",
    label: "Cloudflare",
    url: "https://docs.mcp.cloudflare.com/mcp",
    does: "Search Cloudflare docs and manage Cloudflare services over MCP.",
    authKind: "none",
  },
  {
    name: "vercel",
    label: "Vercel",
    url: "https://mcp.vercel.com",
    does: "Inspect deployments, projects, and logs on Vercel.",
    authKind: "oauth",
  },
];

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
  /** Unconnected MCP preset from the catalog, if present. */
  preset?: McpPreset;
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

/** Converts a free-form label into a valid camelCase MCP connection name. */
function toConnName(raw: string): string {
  const parts = raw
    .trim()
    .replace(/[^a-zA-Z0-9]+/g, " ")
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (parts.length === 0) return "";
  const joined = parts
    .map((part, i) => (i === 0 ? part.toLowerCase() : part[0].toUpperCase() + part.slice(1).toLowerCase()))
    .join("");
  return joined.replace(/^[^a-z]+/, "");
}

/**
 * Replit-style Connections page: a grid of cards for external integrations,
 * authenticated accounts, and MCP servers. Supports adding popular MCP
 * connectors (Granola, Notion, GitHub, Linear, etc.) or custom MCP servers
 * directly from the UI.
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
  const [adding, setAdding] = useState<{ preset?: McpPreset; edit?: Way } | null>(null);
  const [confirmRemove, setConfirmRemove] = useState(false);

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
    setAdding(null);
    setConfirmRemove(false);
    setHunt("");
  }, [agent]);

  useEffect(() => {
    setConfirmRemove(false);
  }, [selectedId]);

  useEffect(() => {
    if (!selectedId && !adding) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        if (adding) setAdding(null);
        else setSelectedId(null);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [selectedId, adding]);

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

  const removeMcp = async (name: string) => {
    setBusy(`remove:${name}`);
    setTrouble("");
    try {
      const now = await api.removeConnection(agent, name);
      setWays(now.connections);
      setTools(now.tools);
      setSelectedId(null);
      setConfirmRemove(false);
      setAsked((n) => n + 1);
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
  const presetByName = new Map(MCP_PRESETS.map((one) => [one.name.toLowerCase(), one]));

  // Build unified card list: external integrations + standalone active connections + unconnected MCP presets.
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
        const isMcp = way.kind === "mcp" || from(`connection ${way.name}`).length > 0 || way.does.includes("publishes for models");
        const preset = presetByName.get(way.name.toLowerCase());
        return {
          id: `way:${way.name}`,
          title: preset?.label ?? way.name,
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
    ...MCP_PRESETS.filter((preset) => !wayByName.has(preset.name) && !coveredConnections.has(preset.name)).map(
      (preset): CardItem => ({
        id: `preset:${preset.name}`,
        title: preset.label,
        does: preset.does,
        preset,
        connected: false,
        ready: null,
        isMcp: true,
        connectionName: preset.name,
      }),
    ),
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
    return `${card.title} ${card.does} ${card.connectionName ?? ""} ${card.way?.url ?? ""} ${card.preset?.url ?? ""}`
      .toLowerCase()
      .includes(query);
  });

  const active = selectedId ? cards.find((one) => one.id === selectedId) ?? null : null;

  const ctaFor = (card: CardItem): { label: string; dot?: "ok" | "warn" } => {
    if (card.preset) return { label: "+ Connect" };
    if (card.ability && !card.connected) return { label: "+ Enable" };
    if (card.ready === false) return { label: card.way?.signIn || card.connectionName === "google" ? "Log in" : "Configure", dot: "warn" };
    if (card.ready === true) return { label: "Connected", dot: "ok" };
    return { label: "Configure" };
  };

  return (
    <>
      <div className="head">
        <h1>Connections</h1>
        <button type="button" className="save-primary" onClick={() => setAdding({})}>
          <Icons.Plus />
          <span>Add connection</span>
        </button>
      </div>
      <p className="empty">
        External accounts, auth governance, and MCP servers for {nameOf(agent)}. Click a card to connect or configure.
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
            ? "No connected integrations yet. Switch to All connections or click Add connection."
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
                onClick={() => {
                  if (card.preset) setAdding({ preset: card.preset });
                  else setSelectedId(card.id);
                }}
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

      {adding && (
        <ConnectionFormModal
          agent={agent}
          preset={adding.preset}
          edit={adding.edit}
          existingNames={new Set((ways ?? []).map((w) => w.name))}
          close={() => setAdding(null)}
          saved={(name, nextWays, nextTools) => {
            setWays(nextWays);
            setTools(nextTools);
            setAdding(null);
            setSelectedId(`way:${name}`);
            setAsked((n) => n + 1);
          }}
        />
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
                {active.way?.editable && (
                  <button
                    type="button"
                    className="small"
                    disabled={busy !== ""}
                    onClick={() => {
                      const editWay = active.way!;
                      setSelectedId(null);
                      setAdding({ edit: editWay });
                    }}
                  >
                    Edit
                  </button>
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

              {active.way?.url && (
                <div className="conn-url-row">
                  <span className="dim">Server</span>
                  <code>{active.way.url}</code>
                </div>
              )}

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

              {active.way?.editable && (
                <div className="conn-modal-footer">
                  {!confirmRemove ? (
                    <button
                      type="button"
                      className="small danger-btn"
                      disabled={busy !== ""}
                      onClick={() => setConfirmRemove(true)}
                    >
                      Remove connection
                    </button>
                  ) : (
                    <div className="conn-confirm-remove">
                      <span className="dim">Remove {active.title} from {nameOf(agent)}?</span>
                      <button
                        type="button"
                        className="small danger-btn"
                        disabled={busy !== ""}
                        onClick={() => void removeMcp(active.way!.name)}
                      >
                        {busy === `remove:${active.way.name}` ? "Removing…" : "Yes, remove"}
                      </button>
                      <button
                        type="button"
                        className="small plain"
                        disabled={busy !== ""}
                        onClick={() => setConfirmRemove(false)}
                      >
                        Cancel
                      </button>
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </>
  );
}

/** Modal to add a new MCP connection (from a preset or custom server) or edit an existing one. */
function ConnectionFormModal({
  agent,
  preset,
  edit,
  existingNames,
  close,
  saved,
}: {
  agent: string;
  preset?: McpPreset;
  edit?: Way;
  existingNames: Set<string>;
  close: () => void;
  saved: (name: string, connections: Way[], tools: AgentTool[]) => void;
}) {
  const isEdit = Boolean(edit);
  const initialAuth: AuthKind = edit
    ? edit.oauth
      ? "oauth"
      : edit.headerNames?.length
        ? "headers"
        : edit.hasToken
          ? "token"
          : "none"
    : preset?.authKind ?? "oauth";

  const [picked, setPicked] = useState<string>(preset?.name ?? "custom");
  const [name, setName] = useState(edit?.name ?? preset?.name ?? "");
  const [url, setUrl] = useState(edit?.url ?? preset?.url ?? "");
  const [does, setDoes] = useState(edit?.does ?? preset?.does ?? "");
  const [authKind, setAuthKind] = useState<AuthKind>(initialAuth);
  const [governance, setGovernance] = useState<"per-user" | "shared">(edit?.auth ?? "per-user");
  const [token, setToken] = useState("");
  const [clearToken, setClearToken] = useState(false);
  const [headers, setHeaders] = useState<{ key: string; value: string }[]>(
    edit?.headerNames?.length ? edit.headerNames.map((key) => ({ key, value: "" })) : [{ key: "", value: "" }],
  );
  const [busy, setBusy] = useState(false);
  const [trouble, setTrouble] = useState("");

  const selectPreset = (next?: McpPreset) => {
    setTrouble("");
    if (!next) {
      setPicked("custom");
      setName("");
      setUrl("");
      setDoes("");
      setAuthKind("token");
      setToken("");
      return;
    }
    setPicked(next.name);
    setName(next.name);
    setUrl(next.url);
    setDoes(next.does);
    setAuthKind(next.authKind);
    setToken("");
  };

  const activePreset = MCP_PRESETS.find((p) => p.name === picked);

  async function submit(event: FormEvent) {
    event.preventDefault();
    const cleanName = isEdit ? edit!.name : toConnName(name);
    if (!cleanName) {
      setTrouble("Give the connection a name starting with a letter (e.g. granola, notion, myServer).");
      return;
    }
    if (!url.trim()) {
      setTrouble("Enter the MCP server URL (https://...).");
      return;
    }
    setBusy(true);
    setTrouble("");
    try {
      const headerMap: Record<string, string> = {};
      if (authKind === "headers") {
        for (const row of headers) {
          if (row.key.trim()) headerMap[row.key.trim()] = row.value.trim();
        }
      }
      const res = await api.saveConnection(agent, {
        name: cleanName,
        url: url.trim(),
        ...(does.trim() ? { does: does.trim() } : {}),
        oauth: authKind === "oauth",
        ...(authKind === "oauth" ? { auth: governance } : {}),
        ...(authKind === "token" && token.trim() ? { token: token.trim() } : {}),
        ...(authKind === "token" && clearToken ? { clearToken: true } : {}),
        ...(authKind === "none" && isEdit && edit?.hasToken ? { clearToken: true } : {}),
        ...(authKind === "headers" ? { headers: headerMap } : isEdit && edit?.headerNames?.length ? { headers: {} } : {}),
        replace: isEdit,
      });
      saved(cleanName, res.connections, res.tools);
    } catch (error) {
      setTrouble((error as Error).message);
      setBusy(false);
    }
  }

  return (
    <div
      className="modal-backdrop"
      role="presentation"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget && !busy) close();
      }}
    >
      <div className="modal conn-modal" role="dialog" aria-modal="true" aria-label={isEdit ? `Edit ${edit!.name}` : "Add connection"}>
        <div className="skill-modal-head">
          <div className="skill-modal-title">
            <div className="skill-modal-title-row">
              <ConnectionIcon id={name || "mcp"} name={name || "MCP"} />
              <h2>{isEdit ? `Edit ${edit!.name}` : "Add connection"}</h2>
              <span className="conn-badge mcp">MCP</span>
            </div>
          </div>
          <div className="skill-modal-controls">
            <button type="button" className="close" aria-label="Close" onClick={close} disabled={busy}>
              <Icons.Close />
            </button>
          </div>
        </div>

        <form className="conn-modal-body skill-create-form" onSubmit={(event) => void submit(event)}>
          {!isEdit && (
            <div className="conn-modal-section">
              <h3>Choose a connector or custom MCP server</h3>
              <div className="conn-preset-list">
                <button
                  type="button"
                  className={`conn-preset-chip${picked === "custom" ? " active" : ""}`}
                  onClick={() => selectPreset(undefined)}
                >
                  Custom MCP
                </button>
                {MCP_PRESETS.filter((p) => !existingNames.has(p.name)).map((p) => (
                  <button
                    key={p.name}
                    type="button"
                    className={`conn-preset-chip${picked === p.name ? " active" : ""}`}
                    onClick={() => selectPreset(p)}
                  >
                    {p.label}
                  </button>
                ))}
              </div>
            </div>
          )}

          {trouble && (
            <p className="empty bad" style={{ margin: 0 }}>
              {trouble}
            </p>
          )}

          <div className="routine-form-row">
            <label className="skill-field">
              <span>Name</span>
              <input
                value={name}
                disabled={isEdit || busy}
                placeholder="granola"
                onChange={(event) => setName(event.target.value)}
              />
            </label>
            <label className="skill-field">
              <span>Server URL (Streamable HTTP)</span>
              <input
                value={url}
                disabled={busy}
                placeholder="https://mcp.example.com/mcp"
                onChange={(event) => setUrl(event.target.value)}
              />
            </label>
          </div>

          <label className="skill-field">
            <span>Description (optional)</span>
            <input
              value={does}
              disabled={busy}
              placeholder="What this MCP server lets the agent do"
              onChange={(event) => setDoes(event.target.value)}
            />
          </label>

          <div className="conn-modal-section">
            <h3>Authentication</h3>
            <div className="conn-tabs" role="tablist" aria-label="Authentication method">
              {(
                [
                  ["oauth", "OAuth 2.1"],
                  ["token", "Bearer token"],
                  ["headers", "Custom headers"],
                  ["none", "None"],
                ] as const
              ).map(([kind, label]) => (
                <button
                  key={kind}
                  type="button"
                  role="tab"
                  aria-selected={authKind === kind}
                  className={`conn-tab${authKind === kind ? " active" : ""}`}
                  onClick={() => setAuthKind(kind)}
                  disabled={busy}
                >
                  {label}
                </button>
              ))}
            </div>

            {authKind === "oauth" && (
              <div className="conn-auth-box">
                <p className="dim" style={{ margin: 0 }}>
                  Uses MCP OAuth 2.1 sign-in. After adding, click <strong>Sign in</strong> to authorize {name || "this server"} in your browser.
                </p>
                <label className="skill-field">
                  <span>Governance</span>
                  <select
                    value={governance}
                    disabled={busy}
                    onChange={(event) => setGovernance(event.target.value as "per-user" | "shared")}
                  >
                    <option value="per-user">Per-user (each user signs in to their own account)</option>
                    <option value="shared">Shared (admin signs in once for everyone)</option>
                  </select>
                </label>
              </div>
            )}

            {authKind === "token" && (
              <div className="conn-auth-box">
                <label className="skill-field">
                  <span>Bearer token (stored in .env)</span>
                  <input
                    type="password"
                    value={token}
                    disabled={busy || clearToken}
                    placeholder={
                      isEdit && edit?.hasToken
                        ? "Leave blank to keep existing token"
                        : activePreset?.tokenHint ?? "Paste API key or bearer token"
                    }
                    onChange={(event) => setToken(event.target.value)}
                  />
                </label>
                {isEdit && edit?.hasToken && (
                  <label className="conn-check">
                    <input
                      type="checkbox"
                      checked={clearToken}
                      disabled={busy}
                      onChange={(event) => {
                        setClearToken(event.target.checked);
                        if (event.target.checked) setToken("");
                      }}
                    />
                    <span>Remove saved token</span>
                  </label>
                )}
              </div>
            )}

            {authKind === "headers" && (
              <div className="conn-auth-box">
                <p className="dim" style={{ margin: 0 }}>
                  Header values are stored in <code>.env</code> and never hardcoded in <code>agent.ts</code>.
                </p>
                {headers.map((row, index) => (
                  <div key={index} className="conn-header-row">
                    <input
                      value={row.key}
                      disabled={busy}
                      placeholder="Header name (e.g. X-API-Key)"
                      onChange={(event) =>
                        setHeaders((prev) => prev.map((r, i) => (i === index ? { ...r, key: event.target.value } : r)))
                      }
                    />
                    <input
                      type="password"
                      value={row.value}
                      disabled={busy}
                      placeholder={isEdit && edit?.headerNames?.includes(row.key) ? "Leave blank to keep" : "Value"}
                      onChange={(event) =>
                        setHeaders((prev) => prev.map((r, i) => (i === index ? { ...r, value: event.target.value } : r)))
                      }
                    />
                    {headers.length > 1 && (
                      <button
                        type="button"
                        className="small plain"
                        disabled={busy}
                        onClick={() => setHeaders((prev) => prev.filter((_, i) => i !== index))}
                      >
                        Remove
                      </button>
                    )}
                  </div>
                ))}
                <div>
                  <button
                    type="button"
                    className="small"
                    disabled={busy}
                    onClick={() => setHeaders((prev) => [...prev, { key: "", value: "" }])}
                  >
                    + Add header
                  </button>
                </div>
              </div>
            )}

            {authKind === "none" && (
              <p className="dim" style={{ margin: 0 }}>
                No authentication headers will be sent. Good for public or local MCP servers.
              </p>
            )}
          </div>

          <div className="conn-modal-footer">
            <button type="submit" className="save-primary" disabled={busy || !name.trim() || !url.trim()}>
              {busy ? (isEdit ? "Saving…" : "Connecting…") : isEdit ? "Save changes" : "Add connection"}
            </button>
            <button type="button" className="plain" onClick={close} disabled={busy}>
              Cancel
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
