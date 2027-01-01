#!/usr/bin/env node
// Stdio MCP bridge for external coding CLIs (Claude Code, Codex, Gemini, etc.).
// Works from any directory — does not require chloe.config.ts in cwd.
//
// Usage:
//   npx chloe mcp [agent] [--url http://127.0.0.1:3067] [--token chloe_...] [--tools a,b]
//
// Environment:
//   CHLOE_URL          Chloe server base URL (default: http://127.0.0.1:3067)
//   CHLOE_TOKEN        Chloe API token
//   CHLOE_TOKEN_FILE   Path to a file holding the Chloe API token (read fresh each call)
import { existsSync, readFileSync } from "node:fs";
import { createInterface } from "node:readline";

const args = process.argv.slice(2);
let agent: string | undefined;
let urlFlag: string | undefined;
let tokenFlag: string | undefined;
let toolsFlag: string | undefined;

for (let i = 0; i < args.length; i++) {
  const one = args[i];
  if (one === "--url" && args[i + 1]) urlFlag = args[++i];
  else if (one === "--token" && args[i + 1]) tokenFlag = args[++i];
  else if (one === "--tools" && args[i + 1]) toolsFlag = args[++i];
  else if (one === "--help" || one === "-h") {
    process.stderr.write(
      "Usage: chloe mcp [agent] [--url http://127.0.0.1:3067] [--token chloe_...] [--tools name1,name2]\n" +
        "Reads CHLOE_URL, CHLOE_TOKEN or CHLOE_TOKEN_FILE from the environment.\n",
    );
    process.exit(0);
  } else if (!one.startsWith("-") && !agent) {
    agent = one;
  }
}

const baseUrl = (urlFlag || process.env.CHLOE_URL || "http://127.0.0.1:3067").replace(/\/+$/, "");

function readToken(): string {
  if (tokenFlag) return tokenFlag.trim();
  if (process.env.CHLOE_TOKEN?.trim()) return process.env.CHLOE_TOKEN.trim();
  const file = process.env.CHLOE_TOKEN_FILE?.trim();
  if (file && existsSync(file)) return readFileSync(file, "utf8").trim();
  return "";
}

const query = new URLSearchParams();
if (toolsFlag) query.set("tools", toolsFlag);
const qs = query.toString() ? `?${query.toString()}` : "";
const endpoint = agent
  ? `${baseUrl}/api/agents/${encodeURIComponent(agent)}/mcp${qs}`
  : `${baseUrl}/api/mcp${qs}`;

function write(message: unknown): void {
  process.stdout.write(`${JSON.stringify(message)}\n`);
}

let queue = Promise.resolve();

createInterface({ input: process.stdin }).on("line", (line) => {
  const trimmed = line.trim();
  if (!trimmed) return;
  queue = queue.then(async () => {
    let parsed: { id?: string | number | null };
    try {
      parsed = JSON.parse(trimmed) as { id?: string | number | null };
    } catch {
      write({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error" } });
      return;
    }

    const token = readToken();
    const headers: Record<string, string> = { "content-type": "application/json" };
    if (token) headers.authorization = `Bearer ${token}`;

    try {
      const response = await fetch(endpoint, { method: "POST", headers, body: trimmed });
      if (response.status === 202) return;
      const text = await response.text();
      if (!response.ok) {
        let message = `Chloe MCP returned HTTP ${response.status}`;
        try {
          const err = JSON.parse(text) as { error?: string | { message?: string } };
          if (typeof err.error === "string") message = err.error;
          else if (err.error?.message) message = err.error.message;
        } catch {
          if (text) message = `${message}: ${text.slice(0, 200)}`;
        }
        if (parsed.id !== undefined) {
          write({ jsonrpc: "2.0", id: parsed.id ?? null, error: { code: -32000, message } });
        } else {
          process.stderr.write(`chloe mcp: ${message}\n`);
        }
        return;
      }
      if (text.trim()) {
        // MCP stdio transport requires one JSON-RPC message per line (no embedded newlines).
        write(JSON.parse(text));
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      if (parsed.id !== undefined) {
        write({ jsonrpc: "2.0", id: parsed.id ?? null, error: { code: -32000, message: `Could not reach Chloe at ${endpoint}: ${message}` } });
      } else {
        process.stderr.write(`chloe mcp: ${message}\n`);
      }
    }
  });
});
