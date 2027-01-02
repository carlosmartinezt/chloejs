import { useCallback, useEffect, useState } from "react";

import * as Icons from "./views/components/Icons.tsx";
import { AgentChanges } from "./views/components/Changes.tsx";
import { Collapse } from "./views/components/Collapse.tsx";
import { ContextMenu, type Choice } from "./views/components/ContextMenu.tsx";
import { Link } from "./views/components/Link.tsx";
import { NewAgent } from "./views/components/NewAgent.tsx";
import { api, EVERYTHING, NeedsSignIn, servesFrom, type Serves } from "./lib/api.ts";
import { kindOf, nameOf, many, shareNames, ZONE } from "./lib/format.ts";
import { allowed, landing, may, NOT_GIVEN } from "./lib/given.ts";
import { go, href, read, type View } from "./lib/route.ts";
import { lastAgent, lastFile } from "./lib/tabs.ts";
import { modelChoices, type Offered } from "./lib/models.ts";
import type { AgentSummary, Entry, Given, Me, ParkedRun, RunRow } from "./lib/types.ts";
import { Api } from "./views/Api.tsx";
import { Chat } from "./views/Chat.tsx";
import { Shared } from "./views/Shared.tsx";
import { Doorway } from "./views/Doorway.tsx";
import { Open } from "./views/Files.tsx";
import { Channels } from "./views/Channels.tsx";
import { Connections } from "./views/Connections.tsx";
import { Purpose } from "./views/Purpose.tsx";
import { SystemPrompt } from "./views/SystemPrompt.tsx";
import { Invitation } from "./views/Invitation.tsx";
import { NewPassword } from "./views/NewPassword.tsx";
import { Routines } from "./views/Routines.tsx";
import { Skills } from "./views/Skills.tsx";
import { Abilities } from "./views/Abilities.tsx";
import { Help } from "./views/Help.tsx";
import { Account } from "./views/Account.tsx";
import { Appearance } from "./views/Appearance.tsx";
import { Configuration } from "./views/Configuration.tsx";
import { Log } from "./views/Log.tsx";
import { Memory } from "./views/Memory.tsx";
import { People } from "./views/People.tsx";
import { Tokens } from "./views/Tokens.tsx";

/** "2 Oct": the day, where the box is. */
const day = (iso: string): string => new Date(iso).toLocaleDateString("en-GB", { timeZone: ZONE, day: "numeric", month: "short" });

export function App() {
  const [loadedAgents, setAgents] = useState<AgentSummary[] | null>(null);
  const agents = loadedAgents ?? [];
  const [runs, setRuns] = useState<RunRow[]>([]);
  const [parked, setParked] = useState<ParkedRun[]>([]);
  const [running, setRunning] = useState<string[]>([]);

  const [trouble, setTrouble] = useState("");
  const [view, setView] = useState<View>(() => read());
  const [creatingAgent, setCreatingAgent] = useState(false);
  useEffect(() => {
    if (!creatingAgent) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setCreatingAgent(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [creatingAgent]);
  // The folder of whichever agent is active in settings, fetched once for Overview/Files.
  const [files, setFiles] = useState<Entry[] | null>(null);
  // Nothing is asked for until this is known, so a server with no agents is
  // never asked about them.
  const [serves, setServes] = useState<Serves | null>(null);
  // The owner, or somebody they invited. Nothing is drawn until it is known, so
  // somebody invited never sees the owner's page first.
  const [me, setMe] = useState<Me | null>(null);

  const here = "agent" in view ? view.agent : undefined;
  // Remember the last agent visited so system/user settings pages keep the
  // left sidebar anchored to that agent.
  const [lastSeenAgent, setLastSeenAgent] = useState<string | undefined>(() => lastAgent() ?? undefined);
  useEffect(() => {
    if (here) setLastSeenAgent(here);
  }, [here]);

  // None needs a session: the way in, the list of routes, an invitation and a password link.
  const out = view.at === "signin" || view.at === "api" || view.at === "invitation" || view.at === "password";

  useEffect(() => {
    const follow = () => setView(read());
    window.addEventListener("popstate", follow);
    return () => window.removeEventListener("popstate", follow);
  }, []);

  /**
   * No session, so show the way in. Which of the two forms it is comes from the
   * server, because only it knows whether an account has been made yet.
   */
  const wayIn = useCallback(async () => {
    const { exists } = await api.account().catch(() => ({ exists: true }));
    go({ at: "signin", making: !exists });
  }, []);

  useEffect(() => {
    let stale = false;
    api.routes().then(
      (routes) => !stale && setServes(servesFrom(routes)),
      () => !stale && setServes(EVERYTHING),
    );
    return () => void (stale = true);
  }, []);

  const refreshMe = useCallback(() => {
    if (out) return;
    api.me().then(
      (who) => setMe(who),
      (error) => {
        if (error instanceof NeedsSignIn) return void wayIn();
        // A runtime from before anybody could be invited has nobody but its owner.
        setMe({ owner: true });
      },
    );
  }, [out, wayIn]);

  useEffect(() => {
    refreshMe();
  }, [refreshMe]);

  const refresh = useCallback(async () => {
    if (!serves?.agents) return;
    try {
      const [all, history, waiting, health] = await Promise.all([api.agents(), api.runs(150), api.parked(), api.health()]);
      shareNames(all);
      setAgents(all);
      setRuns(history);
      setParked(waiting);
      setRunning(health.running);
      setTrouble("");
    } catch (error) {
      if (error instanceof NeedsSignIn) return void wayIn();
      setTrouble((error as Error).message);
    }
  }, [wayIn, serves]);

  useEffect(() => {
    if (!out) void refresh();
  }, [refresh, out]);

  // Not until the runtime has said it has agents to ask about. An agent's files
  // are the owner's alone.
  const owner = me?.owner === true;
  useEffect(() => {
    if (!here || !serves?.agents || !owner) return setFiles(null);
    let stale = false;
    setFiles(null);
    api.files(here).then((entries) => !stale && setFiles(entries), () => !stale && setFiles([]));
    return () => {
      stale = true;
    };
  }, [here, serves, owner]);

  async function fire(agent: string, job: string) {
    await api.fire(agent, job);
    setTimeout(() => void refresh(), 1200);
  }

  // Somebody the owner invited: each agent they may reach, with what they were
  // given on it. Null for the owner.
  const given: Given | null = me && !me.owner ? me.given : null;
  const ids = agents.length ? agents.map((one) => one.id) : Object.keys(given ?? {});
  const mayHere = !given || allowed(given, view);

  /** The agents somebody invited may reach `what` on. The owner, every one. */
  const reach = (what: (agent: string) => boolean) => agents.filter((one) => what(one.id));
  const chats = reach((agent) => !given || may(given, agent, "chat"));
  const routines = reach((agent) => !given || allowed(given, { at: "routines", agent }));
  const reads = !given || allowed(given, { at: "log" });
  // Viewing as somebody is their chat: a memory's file opens with a pass, which is a write.
  const viewing = me && !me.owner && me.viewing ? me : null;
  const memories = viewing ? [] : reach((agent) => !given || may(given, agent, "memory"));

  // Default agent: configured `defaultAgent` if available, else first chat-capable agent, else first agent.
  const defaultAgent =
    (me?.defaultAgent && chats.some((one) => one.id === me.defaultAgent) ? me.defaultAgent : undefined) ??
    chats[0]?.id ??
    agents[0]?.id;

  // Active agent for the Settings sidebar: the one in the URL, or last visited, or default.
  const activeAgent =
    here ??
    (lastSeenAgent && agents.some((one) => one.id === lastSeenAgent) ? lastSeenAgent : undefined) ??
    defaultAgent;

  // Root ("/") always opens New Chat on the default agent (no "All agents" page).
  // Somebody invited who is somewhere they were not given goes to the first place they were.
  const landAt: View | null =
    given && !mayHere
      ? landing(given, ids, activeAgent)
      : view.at === "home" && defaultAgent && (!given || may(given, defaultAgent, "chat"))
        ? { at: "chat", agent: defaultAgent }
        : null;

  useEffect(() => {
    if (!landAt) return;
    window.history.replaceState(landAt, "", href(landAt));
    setView(landAt);
  }, [landAt && href(landAt)]);

  const busy = running.length;

  if (view.at === "api") return <Api />;
  if (view.at === "signin") return <Doorway making={view.making} />;
  if (view.at === "invitation") return <Invitation code={view.code} />;
  if (view.at === "password") return <NewPassword code={view.code} />;
  if (!serves || !me) return null;

  const createModal = creatingAgent && owner && (
    <div
      className="modal-backdrop"
      role="presentation"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) setCreatingAgent(false);
      }}
    >
      <div className="modal create-modal" role="dialog" aria-modal="true" aria-label="Create Agent">
        <NewAgent
          done={() => setCreatingAgent(false)}
          made={async (id) => {
            setCreatingAgent(false);
            await refresh();
            go({ at: "chat", agent: id });
          }}
        />
      </div>
    </div>
  );

  const routinesOf = (agent: string) => (
    <Routines
      agent={agents.find((one) => one.id === agent)}
      id={agent}
      running={running}
      fire={fire}
      cannot={given && !may(given, agent, "run") ? NOT_GIVEN : undefined}
      owner={!given}
      onUpdated={() => void refresh()}
    />
  );

  if (view.at === "shared") {
    return (
      <>
        {viewing && <Viewing who={viewing.name || viewing.email} />}
        <Shared thread={view.thread} />
      </>
    );
  }

  // Waiting for agents to load before redirecting "/" to the default agent's New Chat.
  if (view.at === "home" && serves.agents && loadedAgents === null) {
    return (
      <>
        {viewing && <Viewing who={viewing.name || viewing.email} />}
        <main className="pane front">
          {trouble ? <p className="bad">{trouble}</p> : <p className="dim" role="status">Loading…</p>}
        </main>
      </>
    );
  }

  // Brand-new server with zero agents: offer to create the first agent.
  if (view.at === "home" && agents.length === 0) {
    return (
      <>
        {viewing && <Viewing who={viewing.name || viewing.email} />}
        <main className="pane front">
          {owner ? (
            <NewAgent
              done={() => {}}
              made={async (id) => {
                await refresh();
                go({ at: "chat", agent: id });
              }}
            />
          ) : (
            <p className="empty frame">No agents are available yet.</p>
          )}
        </main>
      </>
    );
  }

  // Chat screen (and Routines inside the Chat shell): full window with left conversation sidebar.
  if ((view.at === "chat" || view.at === "routines") && mayHere) {
    const settingsTarget: View | null = owner
      ? { at: "agent", agent: view.agent }
      : memories[0]
        ? lastOf("memory", memories, view)
        : reads
          ? { at: "log", agent: may(given!, view.agent, "read") ? view.agent : undefined }
          : null;
    return (
      <>
        {viewing && <Viewing who={viewing.name || viewing.email} />}
        <Chat
          agent={view.agent}
          thread={view.at === "chat" ? view.thread : undefined}
          about={view.at === "chat" ? view.about : undefined}
          owner={owner}
          showRoutines={owner || Boolean(given && allowed(given, { at: "routines", agent: view.agent }))}
          readOnly={Boolean(viewing)}
          pane={view.at === "routines" ? routinesOf(view.agent) : undefined}
          railTop={
            <>
              <Link to={{ at: "chat", agent: defaultAgent ?? view.agent }} className="mark" aria-label="Chloe">
                <span className="glyph" />
              </Link>
              <WhichAgent
                here={view.agent}
                all={chats}
                view={view}
                given={given}
                onCreate={owner ? () => setCreatingAgent(true) : undefined}
              />
            </>
          }
          railFoot={
            <You
              me={me}
              inList
              more={[
                ...(settingsTarget ? [{ label: "Settings", icon: <Icons.Settings />, run: () => go(settingsTarget) }] : []),
                { label: "Reload", icon: <Icons.Reload />, run: () => window.location.reload() },
              ]}
            />
          }
        />
        {createModal}
      </>
    );
  }

  // Settings shell: persistent left sidebar (inspired by Replit) with "Back to chat",
  // agent selector, and grouped Agent / System / User navigation that never shifts
  // as you move between sections.
  const fullHeight = mayHere && (view.at === "log" || view.at === "memory");
  return (
    <>
      {viewing && <Viewing who={viewing.name || viewing.email} />}
      <div className="settings-shell">
        <SettingsRail
          view={view}
          activeAgent={activeAgent}
          agents={agents}
          owner={owner}
          given={given}
          me={me}
          serves={serves}
          memories={memories}
          reads={reads}
          busy={busy}
          trouble={trouble}
          onCreate={owner ? () => setCreatingAgent(true) : undefined}
          onSwitchAgent={(nextId) => {
            setLastSeenAgent(nextId);
            go(switchAgentView(view, nextId, given));
          }}
        />

        {!mayHere ? (
          <main className="pane">
            {!landAt && <p className="empty frame">Nothing here has been given to you yet. Ask whoever invited you.</p>}
          </main>
        ) : fullHeight ? (
          <div className="settings-full">
            {view.at === "log" && (
              <Log agent={view.agent} agents={given ? reach((agent) => may(given, agent, "read")) : agents} open={view.run} />
            )}
            {view.at === "memory" && (
              <Memory agents={agents} agent={view.agent} path={view.path} owner={owner} />
            )}
          </div>
        ) : (
          <main className="pane">
            {view.at === "purpose" && <Purpose agent={view.agent} />}
            {view.at === "skills" && <Skills agent={view.agent} />}
            {view.at === "prompt" && <SystemPrompt agent={view.agent} />}
            {(view.at === "abilities" || view.at === "tools") && <Abilities agent={view.agent} />}
            {view.at === "connections" && <Connections agent={view.agent} />}
            {view.at === "channels" && <Channels agent={view.agent} />}
            {view.at === "agent" && (
              <Agent
                agent={agents.find((one) => one.id === view.agent)}
                owner={me.owner}
                onUpdated={() => void refresh()}
                onDeleted={async (deletedId) => {
                  await refresh();
                  const remaining = agents.filter((one) => one.id !== deletedId);
                  go(remaining[0] ? { at: "chat", agent: remaining[0].id } : { at: "home" });
                }}
              />
            )}
            {view.at === "files" && <AgentFiles agent={view.agent} files={files} />}
            {view.at === "file" && <Open agent={view.agent} path={view.path} />}
            {view.at === "changes" && <AgentChanges agent={view.agent} top />}
            {view.at === "tokens" && <Tokens />}
            {view.at === "people" && <People agents={agents} />}
            {view.at === "account" && <Account onUpdated={refreshMe} />}
            {view.at === "configuration" && <Configuration tab={view.tab} agents={agents} onSaved={refreshMe} />}
            {view.at === "appearance" && <Appearance />}
            {view.at === "help" && <Help />}
          </main>
        )}
      </div>
      {createModal}
    </>
  );
}

/**
 * The persistent left menu bar for all Settings views (Agent, System, User),
 * inspired by Replit: "Back to chat" at the top, agent switcher dropdown below,
 * stable grouped navigation, and the user's name at the bottom.
 */
function SettingsRail({
  view,
  activeAgent,
  agents,
  owner,
  given,
  me,
  serves,
  memories,
  reads,
  busy,
  trouble,
  onCreate,
  onSwitchAgent,
}: {
  view: View;
  activeAgent?: string;
  agents: AgentSummary[];
  owner: boolean;
  given: Given | null;
  me: Me;
  serves: Serves;
  memories: AgentSummary[];
  reads: boolean;
  busy: number;
  trouble: string;
  onCreate?: () => void;
  onSwitchAgent: (id: string) => void;
}) {
  const on = (at: View["at"]) => view.at === at;
  const closeKey =
    view.at === "file"
      ? `${view.at}:${view.agent}:${view.path}`
      : view.at === "memory"
        ? `${view.at}:${view.agent}`
        : "agent" in view
          ? `${view.at}:${view.agent}`
          : view.at;

  const canMemory = Boolean(activeAgent && (!given || memories.some((one) => one.id === activeAgent)));
  const canLog = reads && Boolean(!given || !activeAgent || may(given, activeAgent, "read"));
  const logTarget: View = activeAgent && (!given || may(given, activeAgent, "read")) ? { at: "log", agent: activeAgent } : { at: "log" };

  return (
    <nav className="rail settings-rail" aria-label="Settings">
      <Collapse closeOn={closeKey} label="Settings">
        <div className="settings-rail-top">
          <Link to={activeAgent ? { at: "chat", agent: activeAgent } : { at: "home" }} className="back-to-chat">
            <Icons.ArrowLeft />
            <span>Back to chat</span>
          </Link>
          {agents.length > 0 && (
            <WhichAgent
              here={activeAgent}
              all={agents}
              view={view}
              given={given}
              fullWidth
              onCreate={onCreate}
              onPick={onSwitchAgent}
            />
          )}
        </div>

        <div className="settings-nav">
          {activeAgent && (
            <div className="nav-group">
              <p className="nav-label">Agent</p>
              {owner && (
                <>
                  <Link to={{ at: "agent", agent: activeAgent }} current={on("agent") || on("purpose")}>
                    <Icons.Files />
                    <span>Overview</span>
                  </Link>
                  <Link to={{ at: "prompt", agent: activeAgent }} current={on("prompt")}>
                    <Icons.Eye />
                    <span>System Prompt</span>
                  </Link>
                  <Link to={{ at: "abilities", agent: activeAgent }} current={on("abilities") || on("tools")}>
                    <Icons.Look />
                    <span>Abilities</span>
                  </Link>
                  <Link to={{ at: "skills", agent: activeAgent }} current={on("skills")}>
                    <Icons.Card />
                    <span>Skills</span>
                  </Link>
                  <Link to={{ at: "connections", agent: activeAgent }} current={on("connections")}>
                    <Icons.Out />
                    <span>Connections</span>
                  </Link>
                  <Link to={{ at: "channels", agent: activeAgent }} current={on("channels")}>
                    <Icons.In />
                    <span>Channels</span>
                  </Link>
                  <Link to={{ at: "files", agent: activeAgent }} current={on("files") || on("file")}>
                    <Icons.Folder />
                    <span>Files</span>
                  </Link>
                  <Link to={{ at: "changes", agent: activeAgent }} current={on("changes")}>
                    <Icons.Branch />
                    <span>Changes</span>
                  </Link>
                </>
              )}
              {canMemory && (
                <Link to={{ at: "memory", agent: activeAgent, path: lastFile(activeAgent) }} current={on("memory")}>
                  <Icons.Memory />
                  <span>Memory</span>
                </Link>
              )}
              {canLog && (
                <Link to={logTarget} current={on("log")}>
                  <Icons.Log />
                  <span>Log</span>
                </Link>
              )}
            </div>
          )}

          {owner && (
            <div className="nav-group">
              <p className="nav-label">System</p>
              <Link
                to={{ at: "configuration" }}
                current={view.at === "configuration" && (!view.tab || view.tab === "general")}
              >
                <Icons.Settings />
                <span>General</span>
              </Link>
              <Link
                to={{ at: "configuration", tab: "models" }}
                current={view.at === "configuration" && view.tab === "models"}
              >
                <Icons.Dynamic />
                <span>Models</span>
              </Link>
              <Link
                to={{ at: "configuration", tab: "connections" }}
                current={view.at === "configuration" && view.tab === "connections"}
              >
                <Icons.Out />
                <span>Connections</span>
              </Link>
              <Link
                to={{ at: "configuration", tab: "keys" }}
                current={view.at === "configuration" && view.tab === "keys"}
              >
                <Icons.Key />
                <span>Keys (.env)</span>
              </Link>
              <Link
                to={{ at: "configuration", tab: "file" }}
                current={view.at === "configuration" && view.tab === "file"}
              >
                <Icons.File />
                <span>Config file</span>
              </Link>
              {serves.people && (
                <Link to={{ at: "people" }} current={on("people")}>
                  <Icons.People />
                  <span>People</span>
                </Link>
              )}
              {serves.tokens && (
                <Link to={{ at: "tokens" }} current={on("tokens")}>
                  <Icons.Link />
                  <span>Tokens</span>
                </Link>
              )}
            </div>
          )}

          {owner && (
            <div className="nav-group">
              <p className="nav-label">User</p>
              <Link to={{ at: "account" }} current={on("account")}>
                <Icons.User />
                <span>My account</span>
              </Link>
              <Link to={{ at: "appearance" }} current={on("appearance")}>
                <Icons.Look />
                <span>Appearance</span>
              </Link>
              <Link to={{ at: "help" }} current={on("help")}>
                <Icons.Help />
                <span>Help</span>
              </Link>
            </div>
          )}
        </div>

        {(busy > 0 || trouble) && (
          <div className="rail-status">
            {busy > 0 && <span className="dim num">{many(busy, "run")} now</span>}
            {trouble && <span className="bad num">{trouble}</span>}
          </div>
        )}

        <div className="rail-foot">
          <You
            me={me}
            inList
            more={[{ label: "Reload", icon: <Icons.Reload />, run: () => window.location.reload() }]}
          />
        </div>
      </Collapse>
    </nav>
  );
}

/** The strip across the top while the owner is viewing as somebody, with the way back. */
function Viewing({ who }: { who: string }) {
  return (
    <div className="dev viewing">
      <b>Viewing as {who}</b>
      <span>Read only, and recorded.</span>
      <button className="plain" onClick={() => void api.stopViewing().then(() => window.location.assign("/people"))}>
        Stop viewing
      </button>
    </div>
  );
}

/** Signing out, and back to the way in. */
function signOut(): void {
  void api.signOut().then(() => window.location.assign("/login"));
}

/**
 * Where a view goes when switching to another agent: keeps the same section
 * when it is agent-scoped, or stays on the current system/user page.
 */
function switchAgentView(view: View, agent: string, given: Given | null): View {
  let next: View;
  switch (view.at) {
    case "chat":
      next = { at: "chat", agent };
      break;
    case "memory":
      next = { at: "memory", agent, path: lastFile(agent) };
      break;
    case "log":
      next = { at: "log", agent };
      break;
    case "agent":
      next = { at: "agent", agent };
      break;
    case "files":
    case "file":
      next = { at: "files", agent };
      break;
    case "changes":
      next = { at: "changes", agent };
      break;
    case "purpose":
    case "skills":
    case "prompt":
    case "routines":
    case "abilities":
    case "tools":
    case "channels":
    case "connections":
      next = { at: view.at, agent };
      break;
    default:
      return view;
  }
  return !given || allowed(given, next) ? next : (landing(given, [agent], agent) ?? next);
}

/**
 * Where Memory or other agent-scoped links go: the agent you are with, or
 * were last with, or the first one. A memory also goes back to the file you had open.
 */
function lastOf(what: "agent" | "chat" | "memory" | "routines", agents: AgentSummary[], view: View): View {
  const was = "agent" in view ? view.agent : lastAgent();
  const agent = agents.some((one) => one.id === was) ? (was as string) : agents[0].id;
  return what === "memory" ? { at: "memory", agent, path: lastFile(agent) } : { at: what, agent };
}

/**
 * Which agent you are on, and the others, plus "Create Agent" for the owner.
 */
function WhichAgent({
  here,
  all,
  view,
  given,
  fullWidth,
  onCreate,
  onPick,
}: {
  here?: string;
  all: AgentSummary[];
  view: View;
  given: Given | null;
  fullWidth?: boolean;
  onCreate?: () => void;
  onPick?: (agent: string) => void;
}) {
  const pick = (agent: string) => {
    if (onPick) onPick(agent);
    else go(switchAgentView(view, agent, given));
  };
  return (
    <Picker
      label={here ? nameOf(here) : "Agents"}
      className={fullWidth ? "which full" : "which"}
    >
      {[
        ...all.map((one) => ({
          label: nameOf(one.id),
          run: () => pick(one.id),
          current: one.id === here,
        })),
        ...(onCreate
          ? [
              "line" as Choice,
              { label: "Create Agent", icon: <Icons.Plus />, run: onCreate } as Choice,
            ]
          : []),
      ]}
    </Picker>
  );
}

/** A word with a menu under it. */
function Picker({
  label,
  className,
  children,
}: {
  label: string;
  className?: string;
  /** The menu, passed as the choices rather than as elements. */
  children: Choice[];
}) {
  const [at, setAt] = useState<{ x: number; y: number } | null>(null);
  const close = useCallback(() => setAt(null), []);
  return (
    <>
      <button
        className={className ? `where ${className}` : "where"}
        aria-haspopup="menu"
        aria-expanded={Boolean(at)}
        onMouseDown={(event) => event.stopPropagation()}
        onClick={(event) => {
          const box = event.currentTarget.getBoundingClientRect();
          setAt(at ? null : { x: box.left, y: box.bottom + 6 });
        }}
      >
        <span className="where-label">{label}</span>
        <Icons.Down />
      </button>
      {at && <ContextMenu at={at} close={close} choices={children} />}
    </>
  );
}

/** Dedicated Files view for an agent's own folder. */
function AgentFiles({ agent, files }: { agent: string; files: Entry[] | null }) {
  return (
    <>
      <div className="head">
        <h1>Files</h1>
      </div>
      {files === null ? (
        <p className="dim">Loading</p>
      ) : files.length === 0 ? (
        <p className="empty">No files in this agent's folder.</p>
      ) : (
        <ul className="listing">
          {files.map((entry) => (
            <li key={entry.path}>
              <Link
                to={{ at: "file", agent, path: entry.path }}
                className={entry.dir ? "folder" : kindOf(entry.name)}
              >
                {entry.name}
                {entry.dir ? "/" : ""}
              </Link>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

/** Initials for an agent's overview avatar (up to 2 letters). */
function initialsOf(label: string): string {
  const parts = label.trim().split(/[\s_-]+/).filter(Boolean);
  if (parts.length >= 2) return (parts[0][0] + parts[1][0]).toUpperCase();
  return label.trim().slice(0, 2).toUpperCase() || "?";
}

/** One agent's overview: Replit-style header with avatar, editable fields (saved to agent.ts), and inline Purpose (saved together). */
function Agent({
  agent,
  owner,
  onUpdated,
  onDeleted,
}: {
  agent?: AgentSummary;
  /** The owner may change its fields; anybody else only sees them. */
  owner: boolean;
  onUpdated: () => void;
  onDeleted?: (id: string) => Promise<void>;
}) {
  const [name, setName] = useState(agent?.name ?? "");
  const [identity, setIdentity] = useState(agent?.identity ?? "");
  const [effort, setEffort] = useState(agent?.effort ?? "");
  const [stopSteps, setStopSteps] = useState(agent?.stopSteps ? String(agent.stopSteps) : "");
  const [purposePath, setPurposePath] = useState<string | undefined>(undefined);
  const [purposeText, setPurposeText] = useState<string | null>(null);
  const [purposeSaved, setPurposeSaved] = useState("");
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState(false);
  const [trouble, setTrouble] = useState("");
  const [modeBusy, setModeBusy] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleteTyped, setDeleteTyped] = useState("");
  const [deleting, setDeleting] = useState(false);

  useEffect(() => {
    if (!agent) return;
    setName(agent.name ?? "");
    setIdentity(agent.identity ?? "");
    setEffort(agent.effort ?? "");
    setStopSteps(agent.stopSteps ? String(agent.stopSteps) : "");
    setSaved(false);
    setConfirmDelete(false);
    setDeleteTyped("");
    setTrouble("");
  }, [agent?.id, agent?.name, agent?.identity, agent?.effort, agent?.stopSteps]);

  useEffect(() => {
    if (!agent) return;
    let stale = false;
    setPurposeText(null);
    setPurposePath(undefined);
    api.purpose(agent.id).then(
      async (found) => {
        if (stale) return;
        setPurposePath(found.path);
        if (found.path && owner) {
          try {
            const opened = await api.file(agent.id, found.path);
            if (!stale && !opened.dir) {
              setPurposeText(opened.content);
              setPurposeSaved(opened.content);
              return;
            }
          } catch {
            // Fall back to the rendered purpose text below.
          }
        }
        if (!stale) {
          setPurposeText(found.text);
          setPurposeSaved(found.text);
        }
      },
      () => {
        if (!stale) {
          setPurposeText("");
          setPurposeSaved("");
        }
      },
    );
    return () => void (stale = true);
  }, [agent?.id, owner]);

  if (!agent) return <p className="dim">Loading</p>;

  const nameChanged = name.trim() !== (agent.name ?? "").trim();
  const identityChanged = identity.trim() !== (agent.identity ?? "").trim();
  const effortChanged = effort !== (agent.effort ?? "");
  const initialStop = agent.stopSteps ? String(agent.stopSteps) : "";
  const stopChanged = !agent.stopWhenCode && stopSteps.trim() !== initialStop;
  const purposeEditable = Boolean(owner && purposePath && purposeText !== null);
  const purposeChanged = purposeEditable && purposeText !== purposeSaved;
  const metaDirty = nameChanged || identityChanged || effortChanged || stopChanged;
  const dirty = metaDirty || purposeChanged;

  async function save(event: React.FormEvent) {
    event.preventDefault();
    if (!agent || !dirty || busy) return;
    let parsedStop: number | null | undefined;
    if (stopChanged) {
      if (!stopSteps.trim()) parsedStop = null;
      else {
        const n = Number(stopSteps.trim());
        if (!Number.isInteger(n) || n < 1) {
          setTrouble("Stop when must be a whole number of steps (1 or more), or empty.");
          return;
        }
        parsedStop = n;
      }
    }
    setBusy(true);
    setSaved(false);
    setTrouble("");
    try {
      if (metaDirty) {
        await api.changeMeta(agent.id, {
          ...(nameChanged ? { name } : {}),
          ...(identityChanged ? { identity } : {}),
          ...(effortChanged ? { effort } : {}),
          ...(stopChanged ? { stopSteps: parsedStop } : {}),
        });
      }
      if (purposeChanged && purposePath && purposeText !== null) {
        await api.save(agent.id, purposePath, purposeText);
        setPurposeSaved(purposeText);
      }
      setSaved(true);
      onUpdated();
    } catch (error) {
      setTrouble((error as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function setRouting(mode: "standard" | "best" | "auto") {
    if (!agent || !owner || modeBusy) return;
    setModeBusy(true);
    setTrouble("");
    try {
      if (mode === "standard") await api.ownModel(agent.id, { best: false, auto: false });
      else if (mode === "best") await api.ownModel(agent.id, { best: true, auto: false });
      else await api.ownModel(agent.id, { auto: true, best: false });
      onUpdated();
    } catch (error) {
      setTrouble((error as Error).message);
    } finally {
      setModeBusy(false);
    }
  }

  const displayName = name.trim() || nameOf(agent.id);
  const routing: "standard" | "best" | "auto" = agent.auto ? "auto" : agent.best ? "best" : "standard";

  return (
    <div className="overview">
      <div className="head">
        <h1>Agent overview</h1>
      </div>

      <form className="overview-form" onSubmit={save}>
        <div className="overview-hero">
          <div className="agent-avatar" aria-hidden="true">
            {initialsOf(displayName)}
          </div>
          <div className="overview-hero-fields">
            <div className="overview-row-2">
              <label>
                Agent name
                <input
                  value={name}
                  placeholder={nameOf(agent.id)}
                  readOnly={!owner}
                  onChange={(event) => {
                    setName(event.target.value);
                    setSaved(false);
                  }}
                />
              </label>
              <label>
                ID
                <input value={agent.id} readOnly className="readonly" title="Cannot be changed" />
              </label>
            </div>
            <label>
              Identity
              <input
                value={identity}
                placeholder="Short description of who this agent is"
                readOnly={!owner}
                onChange={(event) => {
                  setIdentity(event.target.value);
                  setSaved(false);
                }}
              />
            </label>
          </div>
        </div>

        <hr className="section-rule" />

        <section className="overview-section">
          <h2>Model &amp; behaviour</h2>
          <div className="overview-grid">
            <div className="field">
              <span className="label">Default model</span>
              {owner ? (
                <OwnModel agent={agent} onUpdated={onUpdated} />
              ) : (
                <span className="dim">
                  {agent.model}
                  {agent.auto ? ", on Auto" : agent.best ? ", Best available" : ""}
                </span>
              )}
              <span className="about">Written directly to agent.ts.</span>
            </div>

            <div className="field">
              <span className="label">Model routing</span>
              <div className="modes" role="group" aria-label="Model routing">
                <button
                  type="button"
                  className="mode"
                  aria-pressed={routing === "standard"}
                  disabled={!owner || modeBusy}
                  onClick={() => void setRouting("standard")}
                >
                  Standard
                </button>
                <button
                  type="button"
                  className="mode"
                  aria-pressed={routing === "best"}
                  disabled={!owner || modeBusy}
                  onClick={() => void setRouting("best")}
                >
                  Best available
                </button>
                <button
                  type="button"
                  className="mode"
                  aria-pressed={routing === "auto"}
                  disabled={!owner || modeBusy || (!agent.quick && !agent.auto)}
                  title={!agent.quick && !agent.auto ? "Set model.quickModel in Configuration to enable Auto" : undefined}
                  onClick={() => void setRouting("auto")}
                >
                  Auto
                </button>
              </div>
              <span className="about">
                {routing === "best"
                  ? "Falls back to another strong model on this box if the current plan hits a limit."
                  : routing === "auto"
                    ? `Uses ${agent.quick ?? "the quick model"} for simple messages and ${agent.declaredModel} for the rest.`
                    : !agent.quick
                      ? <>Always uses the default model. To enable Auto, set a quick model in <Link to={{ at: "configuration" }}>Configuration</Link>.</>
                      : "Always uses the default model."}
              </span>
            </div>

            <label>
              Effort
              <select
                value={effort}
                disabled={!owner}
                onChange={(event) => {
                  setEffort(event.target.value);
                  setSaved(false);
                }}
              >
                <option value="">Default</option>
                <option value="low">Low</option>
                <option value="medium">Medium</option>
                <option value="high">High</option>
                <option value="xhigh">Extra high</option>
              </select>
              <span className="about">How hard the model thinks by default.</span>
            </label>

            {agent.stopWhenCode ? (
              <div className="field">
                <span className="label">Stop when</span>
                <span className="dim">
                  Written as custom code in{" "}
                  <Link to={{ at: "file", agent: agent.id, path: "agent.ts" }}>agent.ts</Link>.
                </span>
              </div>
            ) : (
              <label>
                Stop when (max steps)
                <input
                  type="number"
                  min={1}
                  step={1}
                  inputMode="numeric"
                  value={stopSteps}
                  placeholder="Default"
                  readOnly={!owner}
                  onChange={(event) => {
                    setStopSteps(event.target.value);
                    setSaved(false);
                  }}
                />
                <span className="about">Maximum tool steps per turn (isStepCount in agent.ts).</span>
              </label>
            )}
          </div>
        </section>

        <hr className="section-rule" />

        <section className="overview-section">
          <h2>Purpose</h2>
          <label>
            {purposePath ? `Instructions (${purposePath})` : "Instructions"}
            <textarea
              className="purpose-box"
              rows={14}
              value={purposeText ?? ""}
              placeholder={purposeText === null ? "Loading…" : "What this agent is here to do"}
              readOnly={!purposeEditable}
              onChange={(event) => {
                setPurposeText(event.target.value);
                setSaved(false);
              }}
            />
            {!purposePath && purposeText !== null && (
              <span className="about">
                Defined inline in <Link to={{ at: "file", agent: agent.id, path: "agent.ts" }}>agent.ts</Link>.
              </span>
            )}
          </label>
        </section>

        {owner && (
          <div className="overview-actions">
            <button className="save-primary" type="submit" disabled={!dirty || busy}>
              {busy ? "Saving…" : "Save changes"}
            </button>
            {saved && <span className="dim">Saved.</span>}
          </div>
        )}
        {trouble && <p className="bad">{trouble}</p>}
      </form>

      {owner && (
        <>
          <hr className="section-rule" />
          <section className="overview-section danger-zone">
            <h2>Delete agent</h2>
            {!confirmDelete ? (
              <div className="danger-zone-row">
                <p className="dim">
                  Removes <code>{agent.id}</code> from <code>chloe.config.ts</code> and deletes its <code>agents/{agent.id}/</code> folder.
                </p>
                <button
                  type="button"
                  className="danger-link"
                  onClick={() => {
                    setConfirmDelete(true);
                    setDeleteTyped("");
                  }}
                >
                  Delete agent
                </button>
              </div>
            ) : (
              <div className="danger-zone-confirm">
                <p className="bad">
                  This permanently deletes <code>agents/{agent.id}/</code> and removes it from <code>chloe.config.ts</code>. Type <strong>{agent.id}</strong> to confirm.
                </p>
                <div className="danger-zone-controls">
                  <input
                    type="text"
                    autoFocus
                    value={deleteTyped}
                    placeholder={agent.id}
                    onChange={(event) => setDeleteTyped(event.target.value)}
                  />
                  <button
                    type="button"
                    className="danger-btn"
                    disabled={deleting || deleteTyped.trim() !== agent.id}
                    onClick={async () => {
                      setDeleting(true);
                      setTrouble("");
                      try {
                        await api.deleteAgent(agent.id);
                        await onDeleted?.(agent.id);
                      } catch (error) {
                        setTrouble((error as Error).message);
                        setDeleting(false);
                      }
                    }}
                  >
                    {deleting ? "Deleting…" : "Confirm delete"}
                  </button>
                  <button
                    type="button"
                    className="plain"
                    disabled={deleting}
                    onClick={() => {
                      setConfirmDelete(false);
                      setDeleteTyped("");
                    }}
                  >
                    Cancel
                  </button>
                </div>
              </div>
            )}
          </section>
        </>
      )}
    </div>
  );
}

/**
 * The default model in the agent's agent.ts, and whether it is on Auto or Best
 * available, as a dropdown button. A pick writes straight to agent.ts.
 */
function OwnModel({ agent, onUpdated }: { agent: AgentSummary; onUpdated?: () => void }) {
  const [now, setNow] = useState(agent);
  const [offered, setOffered] = useState<Offered[]>([]);
  const [at, setAt] = useState<{ x: number; y: number } | null>(null);
  const [trouble, setTrouble] = useState("");
  const close = useCallback(() => setAt(null), []);
  useEffect(() => setNow(agent), [agent]);
  useEffect(() => void api.models(agent.id).then(setOffered, () => setOffered([])), [agent.id]);

  async function change(to: { model?: string; auto?: boolean; best?: boolean }) {
    setTrouble("");
    try {
      setNow(await api.ownModel(agent.id, to));
      onUpdated?.();
    } catch (error) {
      setTrouble((error as Error).message);
    }
  }

  return (
    <>
      <button
        type="button"
        className="own-model dropdown-btn"
        aria-haspopup="menu"
        aria-expanded={Boolean(at)}
        onMouseDown={(event) => event.stopPropagation()}
        onClick={(event) => {
          const box = event.currentTarget.getBoundingClientRect();
          setAt(at ? null : { x: box.left, y: box.bottom + 4 });
        }}
      >
        <span className="dropdown-value">
          {now.declaredModel}
          {now.auto && <span className="dim"> · Auto</span>}
          {!now.auto && now.best && <span className="dim"> · Best available</span>}
        </span>
        <Icons.Down />
      </button>
      {trouble && <p className="bad">{trouble}</p>}
      {at && (
        <ContextMenu
          at={at}
          close={close}
          search="Search models"
          choices={[
            {
              label: "Best available",
              current: Boolean(now.best),
              title: `${now.declaredModel}, and when its plan is out, another model this box can run`,
              run: () => void change({ best: !now.best }),
            },
            now.quick || now.auto
              ? {
                  label: "Auto",
                  current: Boolean(now.auto),
                  title: now.quick ? `${now.quick} for an easy message, ${now.declaredModel} for the rest` : undefined,
                  run: () => void change({ auto: !now.auto }),
                }
              : { label: "Auto (needs quick model in Configuration)", run: () => go({ at: "configuration" }) },
            ...modelChoices(offered, (model) => void change({ model }), now.declaredModel),
          ]}
        />
      )}
    </>
  );
}

/**
 * The foot of the left sidebar: the user's name and its menu (Settings, Reload, Sign out).
 */
function You({ me, inList, more = [] }: { me: Me; inList?: boolean; more?: Choice[] }) {
  const [at, setAt] = useState<{ x: number; y: number } | null>(null);
  const close = useCallback(() => setAt(null), []);
  const name = (me.owner ? me.name : me.name || me.email) || "Account";
  const choices: Choice[] = me.owner
    ? [
        ...more,
        ...(more.length ? ["line" as Choice] : []),
        { label: "Sign out", icon: <Icons.SignOut />, run: signOut },
      ]
    : me.viewing
      ? [
          { head: me.email },
          ...more,
          "line",
          { label: "Stop viewing", run: () => void api.stopViewing().then(() => window.location.assign("/people")) },
        ]
      : [
          { head: me.email },
          ...(me.viewed ? [{ head: `${day(me.viewed)}: last viewed by whoever invited you` }] : []),
          ...more,
          "line",
          { label: "Sign out", icon: <Icons.SignOut />, run: signOut },
        ];
  return (
    <>
      <button
        className={inList ? "you in-list" : "you"}
        aria-haspopup="menu"
        aria-expanded={Boolean(at)}
        aria-label="Account"
        // Kept from the menu's own close-on-mousedown, so a second click shuts it.
        onMouseDown={(event) => event.stopPropagation()}
        onClick={(event) => {
          const box = event.currentTarget.getBoundingClientRect();
          setAt(at ? null : { x: box.left, y: box.top });
        }}
      >
        <span className="initial">{name.charAt(0).toUpperCase()}</span>
        <span className="who">{name}</span>
      </button>
      {at && <ContextMenu at={at} from="left" close={close} choices={choices} />}
    </>
  );
}
