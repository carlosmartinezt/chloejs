// A connection to a service's MCP server: the list of tools the service
// publishes for models, reached over HTTP. An agent lists one in its
// `connections`, and gets that service's tools without anybody writing them:
//
//   connections: [mcpConnection({ name: "github", url: "https://api.githubcopilot.com/mcp/",
//     token: process.env.GITHUB_TOKEN, tools: ["list_issues", "get_issue"] })]
//
// Each tool is named like chloe's own, the connection's name then the tool's in
// one word: github's `list_issues` is `githubListIssues`. The list is asked for
// as the agent loads, and a server that does not answer leaves the agent
// loading without those tools, with the reason on the setup page.
//
// A connection reaches whatever its key reaches, so it is for services where
// that is what the agent should have. Narrow it with `tools`. Mail and notes
// are tools of chloe's own instead, bound to what one agent may see.
import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { auth, createMCPClient, UnauthorizedError, type OAuthClientProvider } from "@ai-sdk/mcp";
import { jsonSchema, tool } from "ai";

import { NeedsSignIn, signInFolder, type ConnectionAuth, type SignIn, type ToolConnection } from "#chloe/connections/connection";
import type { Tools } from "#chloe/model/tool";

/** Non-secret metadata attached to an MCP connection for the dashboard. */
export interface McpMeta {
  url: string;
  oauth?: boolean;
  hasToken?: boolean;
  headerNames?: string[];
}

/** The options for `mcpConnection`: which server, its key, and which of its tools to use. */
export interface McpOptions {
  /**
   * The connection's name: one word that starts with a small letter, such as
   * `"github"`. It is also the first word of every tool name it adds:
   * the server's `list_issues` becomes `githubListIssues`. Required.
   */
  name: string;
  /** The server's address, from the service's docs. It must speak MCP over HTTP ("Streamable HTTP"). Required. */
  url: string;
  /**
   * The key, sent as `Authorization: Bearer <key>`. Give the key itself, as
   * `process.env.SOME_NAME`, or a function that returns one. The function is
   * called each time chloe talks to the server, which suits keys that expire
   * soon. Not sent if not set.
   */
  token?: string | (() => string | undefined | Promise<string | undefined>);
  /** Other headers to send, for a server that takes its key some other way. */
  headers?: Record<string, string>;
  /**
   * Authenticate via MCP OAuth 2.1 (Dynamic Client Registration + PKCE), used
   * by remote MCP servers such as Granola, Notion, Linear, Figma, and Vercel.
   */
  oauth?: boolean;
  /** Governance mode for OAuth sign-in: `"shared"` or `"per-user"` (default `"per-user"`). */
  auth?: ConnectionAuth;
  /** Only these tools, by the server's own names, such as `["list_issues"]`. Default: all of the server's tools. */
  tools?: string[];
  /** What the connection is for, in one line, shown on the dashboard. Default: "The tools <host> publishes for models." */
  does?: string;
}

/** A service's MCP server, as `mcpConnection` makes it: a connection that also lists the server's tools for the agent. */
export type McpConnection = ToolConnection & { mcp?: McpMeta };

/** How long a server has to answer as the agent loads, or a call. */
const WAIT = 15_000;

/** Default redirect page that displays the OAuth code for pasting back. */
const OAUTH_REDIRECT = "https://chloejs.org/connected";

/** Extracts an authorization code (and optional state) from a pasted code or full callback URL. */
function extractAuthCode(raw: string): { code: string; state?: string } | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (/^https?:\/\//i.test(trimmed)) {
    try {
      const url = new URL(trimmed);
      const code = url.searchParams.get("code")?.trim();
      if (!code) return null;
      const state = url.searchParams.get("state")?.trim() || undefined;
      return { code, state };
    } catch {
      return null;
    }
  }
  if (!/\s/.test(trimmed) && trimmed.length >= 6) return { code: trimmed };
  return null;
}

/** File-backed OAuth 2.1 client provider stored in `signInFolder("mcp-<name>")` (mode 600). */
function mcpOAuthProvider(
  name: string,
  authMode: ConnectionAuth | undefined,
  onRedirect?: (url: URL) => void,
): OAuthClientProvider {
  const dir = () => signInFolder(`mcp-${name}`, undefined, authMode);
  const ensure = () => mkdirSync(dir(), { recursive: true, mode: 0o700 });
  const file = (part: string) => join(dir(), part);

  const readJson = <T,>(part: string): T | undefined => {
    const path = file(part);
    if (!existsSync(path)) return undefined;
    try {
      return JSON.parse(readFileSync(path, "utf8")) as T;
    } catch {
      return undefined;
    }
  };
  const writeJson = (part: string, value: unknown) => {
    ensure();
    writeFileSync(file(part), JSON.stringify(value, null, 2), { mode: 0o600 });
  };
  const readText = (part: string): string | undefined => {
    const path = file(part);
    return existsSync(path) ? readFileSync(path, "utf8").trim() || undefined : undefined;
  };
  const writeText = (part: string, value: string) => {
    ensure();
    writeFileSync(file(part), value, { mode: 0o600 });
  };
  const remove = (part: string) => {
    const path = file(part);
    if (existsSync(path)) rmSync(path, { force: true });
  };

  return {
    get redirectUrl() {
      return OAUTH_REDIRECT;
    },
    get clientMetadata() {
      return {
        redirect_uris: [OAUTH_REDIRECT],
        token_endpoint_auth_method: "none",
        grant_types: ["authorization_code", "refresh_token"],
        response_types: ["code"],
        client_name: "Chloe",
      };
    },
    clientInformation: () => readJson("client.json"),
    isClientInformationDynamicallyRegistered: () => true,
    saveClientInformation: (info) => writeJson("client.json", info),
    authorizationServerInformation: () => readJson("auth-server.json"),
    saveAuthorizationServerInformation: (info) => writeJson("auth-server.json", info),
    tokens: () => readJson("tokens.json"),
    saveTokens: (tokens) => writeJson("tokens.json", tokens),
    redirectToAuthorization: (url) => {
      if (onRedirect) onRedirect(url);
      else throw new UnauthorizedError(`Sign in to ${name} to continue.`);
    },
    saveCodeVerifier: (verifier) => writeText("verifier.txt", verifier),
    codeVerifier: () => {
      const verifier = readText("verifier.txt");
      if (!verifier) throw new Error(`No ${name} sign-in is waiting. Start signing in again.`);
      return verifier;
    },
    state: () => randomBytes(16).toString("hex"),
    saveState: (state) => writeText("state.txt", state),
    storedState: () => readText("state.txt"),
    invalidateCredentials: (scope) => {
      if (scope === "all" || scope === "tokens") remove("tokens.json");
      if (scope === "all" || scope === "client") {
        remove("client.json");
        remove("auth-server.json");
      }
      if (scope === "all" || scope === "verifier") {
        remove("verifier.txt");
        remove("state.txt");
      }
    },
  };
}

/** `list_issues` as `ListIssues`, so `github` and it make `githubListIssues`. */
export function toolName(connection: string, name: string): string {
  const words = name.split(/[^a-zA-Z0-9]+/).filter(Boolean);
  return connection + words.map((one) => one[0].toUpperCase() + one.slice(1)).join("");
}

/** The text of what a tool handed back, its parts one after another. */
function textOf(content: unknown): string {
  if (!Array.isArray(content)) return JSON.stringify(content);
  return content
    .map((part: { type?: string; text?: string }) => (part.type === "text" ? (part.text ?? "") : JSON.stringify(part)))
    .join("\n");
}

/**
 * Connects an agent to a service's MCP server. An MCP server is a list of
 * tools that a service offers to models, reached over HTTP. Put the result in
 * the agent's `connections`, and the agent gets those tools with no code of
 * your own.
 *
 * chloe asks the server for its tools when the agent loads. If the server does
 * not answer, the agent loads without them and the dashboard says why. Throws
 * at once if `name` is not one word starting with a small letter.
 *
 * The tools can do whatever the key allows. Use `tools` to give the agent
 * only the ones it needs.
 *
 * ```ts
 * connections: [mcpConnection({ name: "github", url: "https://api.githubcopilot.com/mcp/",
 *   token: process.env.GITHUB_TOKEN, tools: ["list_issues", "get_issue"] })]
 * ```
 */
export function mcpConnection(options: McpOptions): McpConnection {
  if (!/^[a-z][a-zA-Z0-9]*$/.test(options.name)) {
    throw new Error(`mcpConnection: name is one word starting with a small letter, like "github", not ${JSON.stringify(options.name)}.`);
  }
  const authMode: ConnectionAuth | undefined = options.auth ?? (options.oauth ? "per-user" : undefined);
  const provider = () => mcpOAuthProvider(options.name, authMode);
  const headers = async (): Promise<Record<string, string>> => {
    const key = typeof options.token === "function" ? await options.token() : options.token;
    return { ...options.headers, ...(key ? { Authorization: `Bearer ${key}` } : {}) };
  };
  const open = async () =>
    await createMCPClient({
      transport: {
        type: "http",
        url: options.url,
        headers: await headers(),
        ...(options.oauth ? { authProvider: provider() } : {}),
      },
      clientName: "chloe",
      initializationOptions: { timeout: WAIT },
    });

  const oauthSignIn: SignIn | undefined = options.oauth
    ? {
        async start() {
          let captured: URL | undefined;
          const p = mcpOAuthProvider(options.name, authMode, (url) => {
            captured = url;
          });
          // Clear previous tokens so clicking "Sign in again" starts a fresh authorization.
          await p.invalidateCredentials?.("tokens");
          const result = await auth(p, { serverUrl: options.url });
          if (result === "AUTHORIZED") {
            return { say: `Already signed in to ${options.name}.` };
          }
          if (!captured) {
            throw new Error(`Could not start ${options.name} OAuth sign-in: no authorization URL was returned.`);
          }
          return {
            say: `Sign in to ${options.name}, then paste the code the page shows.`,
            link: captured.toString(),
          };
        },
        answers(text: string) {
          const dir = signInFolder(`mcp-${options.name}`, undefined, authMode);
          return existsSync(join(dir, "verifier.txt")) && extractAuthCode(text) !== null;
        },
        async finish(text: string) {
          const parsed = extractAuthCode(text);
          if (!parsed) throw new Error("Paste the code (or the full redirect URL) shown after signing in.");
          const p = provider();
          const result = await auth(p, {
            serverUrl: options.url,
            authorizationCode: parsed.code,
            ...(parsed.state ? { callbackState: parsed.state } : {}),
          });
          if (result !== "AUTHORIZED") {
            throw new Error(`Could not complete ${options.name} sign-in. Try signing in again.`);
          }
          await p.invalidateCredentials?.("verifier");
          return `Signed in to ${options.name}.`;
        },
      }
    : undefined;

  const connection: McpConnection = {
    name: options.name,
    does: options.does ?? `The tools ${new URL(options.url).hostname} publishes for models.`,
    settings: [],
    ...(authMode ? { auth: authMode } : {}),
    ...(oauthSignIn ? { signIn: oauthSignIn } : {}),
    mcp: {
      url: options.url,
      ...(options.oauth ? { oauth: true } : {}),
      ...(options.token !== undefined ? { hasToken: true } : {}),
      ...(options.headers && Object.keys(options.headers).length > 0 ? { headerNames: Object.keys(options.headers) } : {}),
    },
    async missing() {
      if (options.oauth) {
        const tokens = await provider().tokens();
        if (!tokens?.access_token) {
          return [`Not signed in to ${options.name} yet.`];
        }
      } else if (options.token !== undefined && !(typeof options.token === "function" ? await options.token() : options.token)) {
        return [`${options.name} has no key: the token it was handed is empty`];
      }
      try {
        const client = await open();
        await client.close();
        return [];
      } catch (error) {
        if (options.oauth && error instanceof UnauthorizedError) {
          return [`${options.name} sign-in expired. Sign in again.`];
        }
        return [`${options.url} did not answer: ${(error as Error).message}`];
      }
    },
    async tools() {
      if (options.oauth) {
        const tokens = await provider().tokens();
        if (!tokens?.access_token) return {};
      }
      const client = await open();
      let listed;
      try {
        listed = await client.listTools({ options: { timeout: WAIT } });
      } finally {
        await client.close();
      }
      const wanted = options.tools && new Set(options.tools);
      const out: Tools = {};
      for (const one of listed.tools) {
        if (wanted && !wanted.has(one.name)) continue;
        // A client per call: a server restarted between two calls is then
        // nothing anybody has to notice.
        const made = tool({
          description: one.description ?? one.title ?? one.name,
          inputSchema: jsonSchema(one.inputSchema as Parameters<typeof jsonSchema>[0]),
          execute: async (input) => {
            try {
              const client = await open();
              try {
                const result = await client.callTool({
                  name: one.name,
                  arguments: input as Record<string, unknown>,
                  options: { timeout: WAIT * 4 },
                });
                const text = textOf(result.content);
                if (result.isError) throw new Error(text || `${one.name} failed`);
                return text;
              } finally {
                await client.close();
              }
            } catch (error) {
              if (options.oauth && error instanceof UnauthorizedError) {
                throw new NeedsSignIn(options.name, `Sign in to ${options.name} to continue.`);
              }
              throw error;
            }
          },
        });
        // A server's own word that a tool only reads is taken: what it runs is the server's anyway.
        out[toolName(options.name, one.name)] = Object.assign(made, { needs: connection, onlyReads: one.annotations?.readOnlyHint === true });
      }
      return out;
    },
  };
  return connection;
}
