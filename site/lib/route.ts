// Where the page is, as an address and back again. No React: what draws a
// link is views/components/Link.tsx.

/** Sub-pages of System Configuration. */
export type ConfigTab = "general" | "models" | "connections" | "keys" | "file";

/** Where the page is. One of these is one address in the bar. */
export type View =
  | { at: "home" }
  | { at: "agent"; agent: string }
  | { at: "files"; agent: string }
  | { at: "file"; agent: string; path: string }
  | { at: "changes"; agent: string }
  /**
   * A conversation is in the address once it has anything in it, so a reload comes back to it.
   * `about` is a path in its memory: a new conversation, with a link to that file held for the first message.
   */
  | { at: "chat"; agent: string; thread?: string; about?: string }
  /** A conversation somebody shared, to read and not to write. Anybody signed in may open it. */
  | { at: "shared"; thread: string }
  /** What it is told to do, and the words it reaches for when it needs them. */
  | { at: "purpose"; agent: string }
  | { at: "skills"; agent: string }
  /** Everything a reply starts with: its purpose and what the runtime adds. */
  | { at: "prompt"; agent: string }
  /** What it runs on a clock, and what it can do. */
  | { at: "routines"; agent: string }
  /** Everything chloe brings it, built in. */
  | { at: "abilities"; agent: string }
  | { at: "tools"; agent: string }
  /** The ways in it binds, and what it can reach outside this box. */
  | { at: "channels"; agent: string }
  | { at: "connections"; agent: string }
  | { at: "log"; agent?: string; run?: string }
  /** Tokens for other systems: making them and revoking them. */
  | { at: "tokens" }
  /** Who the owner has invited to which agent, and inviting somebody. */
  | { at: "people" }
  /** The page an invitation's link opens. Shown without signing in. */
  | { at: "invitation"; code: string }
  /** The page a password link opens, for choosing a new one. Shown without signing in. */
  | { at: "password"; code: string }
  /** Where one agent remembers things. No path is the top of it. */
  | { at: "memory"; agent: string; path?: string }
  /** Every route the runtime answers, read from GET /api. Shown without signing in. */
  | { at: "api" }
  /** The owner's password and name, and signing out. */
  | { at: "account" }
  /** chloe.config.ts and .env, split into sub-pages: general, models, connections, keys, file. */
  | { at: "configuration"; tab?: ConfigTab }
  /** How this browser shows the page. */
  | { at: "appearance" }
  /** Where to ask the people who make Chloe. */
  | { at: "help" }
  /** Signing in. "making" is the same form when this copy has no account yet. */
  | { at: "signin"; making: boolean };

/** A conversation as it is in the address: without its agent's id in front when it has it. */
const conversation = (agent: string, thread: string): string =>
  thread.startsWith(`${agent}/`) ? thread.slice(agent.length + 1) : thread;

/**
 * An agent is under /agents/ rather than at the top, so that an agent called
 * "runs" is still an agent and not a broken page. Everything of one agent's is
 * under its id: /agents/cc is its chat, /agents/cc/config its overview,
 * /agents/cc/log, and its files under files/, so
 * /agents/tempo/files/skills/analytics.md is that file, where it lives.
 * /log is every agent's log at once.
 */
export function href(view: View): string {
  switch (view.at) {
    case "home":
      return "/";
    case "agent":
      return `/agents/${view.agent}/config`;
    case "files":
      return `/agents/${view.agent}/files`;
    case "file":
      return `/agents/${view.agent}/files/${view.path}`;
    case "changes":
      return `/agents/${view.agent}/changes`;
    case "chat":
      if (view.about) return `/agents/${view.agent}?about=${encodeURIComponent(view.about)}`;
      return view.thread ? `/agents/${view.agent}/chat/${encodeURIComponent(conversation(view.agent, view.thread))}` : `/agents/${view.agent}`;
    case "shared": {
      const agent = view.thread.slice(0, view.thread.indexOf("/"));
      return `/shared/${agent}/${encodeURIComponent(conversation(agent, view.thread))}`;
    }
    case "purpose":
    case "skills":
    case "prompt":
    case "routines":
    case "abilities":
    case "tools":
    case "channels":
    case "connections":
      return `/agents/${view.agent}/${view.at}`;
    case "tokens":
      return "/tokens";
    case "people":
      return "/people";
    case "invitation":
      return `/invitation/${encodeURIComponent(view.code)}`;
    case "password":
      return `/password/${encodeURIComponent(view.code)}`;
    case "configuration":
      return view.tab && view.tab !== "general" ? `/configuration/${view.tab}` : "/configuration";
    case "account":
    case "appearance":
      return `/${view.at}`;
    case "help":
      return "/help";
    case "memory":
      return `/agents/${view.agent}/memory${view.path ? `/${view.path}` : ""}`;
    // The runtime's own: a browser asking for /api gets this page, and anything else the list as JSON.
    case "api":
      return "/api";
    case "signin":
      return view.making ? "/setup" : "/login";
    case "log":
      return (view.agent ? `/agents/${view.agent}/log` : "/log") + (view.run ? `?run=${view.run}` : "");
  }
}

/** The other way round: the address in the bar, read back. */
export function read(path = window.location.pathname, search = window.location.search): View {
  const parts = path.split("/").filter(Boolean).map(decodeURIComponent);
  const run = new URLSearchParams(search).get("run") ?? undefined;
  const thread = new URLSearchParams(search).get("thread") ?? undefined;
  const about = new URLSearchParams(search).get("about");

  if (parts[0] === "login" || parts[0] === "setup") return { at: "signin", making: parts[0] === "setup" };
  if (parts[0] === "account") return { at: "account" };
  if (parts[0] === "appearance") return { at: "appearance" };
  // Settings was one page for all three, and agents still send people to /settings?key=.
  if (parts[0] === "configuration" || parts[0] === "settings") {
    const sub = parts[1];
    const hasKey = new URLSearchParams(search).has("key");
    if (sub === "models" || sub === "connections" || sub === "keys" || sub === "file") {
      return { at: "configuration", tab: sub };
    }
    if (hasKey) return { at: "configuration", tab: "keys" };
    return { at: "configuration" };
  }
  if (parts[0] === "help") return { at: "help" };
  if (parts[0] === "agents" && parts[1]) {
    const [, agent, what, ...rest] = parts;
    if (!what) return about ? { at: "chat", agent, about } : { at: "chat", agent, thread };
    if (what === "config" && !rest.length) return { at: "agent", agent };
    if (what === "files" && !rest.length) return { at: "files", agent };
    if (what === "files" && rest.length) return { at: "file", agent, path: rest.join("/") };
    if (what === "changes" && !rest.length) return { at: "changes", agent };
    if (what === "log" && !rest.length) return { at: "log", agent, run };
    if (what === "chat" && rest.length === 1) return { at: "chat", agent, thread: rest[0].includes("/") ? rest[0] : `${agent}/${rest[0]}` };
    // Before a conversation was a part of the address it was ?thread=, and links to one are still around.
    if (what === "chat" && !rest.length) return { at: "chat", agent, thread };
    if (
      !rest.length &&
      (what === "purpose" ||
        what === "skills" ||
        what === "prompt" ||
        what === "routines" ||
        what === "abilities" ||
        what === "tools" ||
        what === "channels" ||
        what === "connections")
    ) {
      return { at: what, agent };
    }
    if (what === "memory") return { at: "memory", agent, path: rest.join("/") || undefined };
    // A file used to sit straight under the agent, and links to one are still around.
    return { at: "file", agent, path: [what, ...rest].join("/") };
  }
  if (parts[0] === "api" && parts.length === 1) return { at: "api" };
  if (parts[0] === "log") return { at: "log", run };
  if (parts[0] === "tokens") return { at: "tokens" };
  if (parts[0] === "people") return { at: "people" };
  if (parts[0] === "shared" && parts.length >= 3) return { at: "shared", thread: parts.slice(1).join("/") };
  if (parts[0] === "invitation" && parts[1]) return { at: "invitation", code: parts[1] };
  if (parts[0] === "password" && parts[1]) return { at: "password", code: parts[1] };
  // Old addresses: a chat, and a run.
  if (parts[0] === "say" && parts[1]) return { at: "chat", agent: parts[1] };
  if (parts[0] === "run" && parts[1]) return { at: "log", run: parts[1] };
  return { at: "home" };
}

/**
 * Where to go once signed in: `back` in the address, when it is a page of this
 * site's own, or the front page. A link somebody was sent lands where it pointed.
 */
export function afterSignIn(search = window.location.search): string {
  const back = new URLSearchParams(search).get("back");
  // Read as the browser reads it, which drops tabs and newlines and takes a
  // backslash for a slash, so "/\t/elsewhere" cannot leave the site.
  const here = "http://page.invalid";
  const to = back ? new URL(back, here) : null;
  return to && to.origin === here ? to.pathname + to.search + to.hash : "/";
}

export function go(view: View): void {
  // The way in keeps ?back=, which says where to go once signed in, and is the page that sent there when it has none.
  const here = window.location.pathname + window.location.search;
  const sent = here === "/" || read().at === "signin" ? null : here;
  const back = view.at === "signin" ? (new URLSearchParams(window.location.search).get("back") ?? sent) : null;
  window.history.pushState(view, "", href(view) + (back ? `?back=${encodeURIComponent(back)}` : ""));
  window.dispatchEvent(new PopStateEvent("popstate"));
}
