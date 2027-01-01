---
title: Using Chloe from coding agents (MCP)
order: 11.5
summary: Connect Gmail, Drive, Notion, Slack, shared skills, memory, and routines once in Chloe, then use them from Claude Code, Codex, Gemini, or any MCP client in any repo.
---

Claude, Codex, and Gemini work inside your code repositories. Chloe holds what
is shared across all of them on your machine: your accounts, your shared skills,
your personal memory, and your scheduled routines.

Every agent that binds `apiChannel()` is also an MCP server. You set up your
connections once in Chloe, register Chloe once in each coding tool's global
config, and every repo on your machine shares the same tools with no duplicated
credentials.

## Create a scoped token

Make a token for the agent whose tools you want to expose, and save it outside
your code repos (mode 600):

```sh
npx chloe tokens make "coding-clis" --agent chloe
```

Save the printed `chloe_...` token into a private file such as
`~/data/secrets/chloe-mcp-token`.

## Configure your coding tools once

Chloe ships a stdio MCP bridge (`chloe mcp`) that works from any directory on
your machine and reads `CHLOE_TOKEN_FILE` on each request:

**Antigravity** (`~/.gemini/config/mcp_config.json`):

```json
{
  "mcpServers": {
    "chloe": {
      "command": "node",
      "args": ["/path/to/chloejs/bin/chloe.js", "mcp", "chloe"],
      "env": {
        "CHLOE_URL": "http://127.0.0.1:3067",
        "CHLOE_TOKEN_FILE": "/home/you/data/secrets/chloe-mcp-token"
      }
    }
  }
}
```

**Codex** (`~/.codex/config.toml`):

```toml
[mcp_servers.chloe]
command = "node"
args = ["/path/to/chloejs/bin/chloe.js", "mcp", "chloe"]
env = { CHLOE_URL = "http://127.0.0.1:3067", CHLOE_TOKEN_FILE = "/home/you/data/secrets/chloe-mcp-token" }
```

**Claude Code** (user scope):

```sh
claude mcp add -s user chloe \
  -e CHLOE_URL=http://127.0.0.1:3067 \
  -e CHLOE_TOKEN_FILE=/home/you/data/secrets/chloe-mcp-token \
  -- node /path/to/chloejs/bin/chloe.js mcp chloe
```

Clients that speak Streamable HTTP directly can connect to
`http://127.0.0.1:3067/api/mcp` (or `/api/agents/<id>/mcp`) with
`Authorization: Bearer <token>`.

## What is exposed

- **Every connected tool on the agent** (Gmail, Calendar, Drive, Notion, Slack,
  Outlook, web search, memory tools, and custom tools). Tools that edit Chloe's
  own code (`selfWriteFile`) are never exposed over MCP.
- **Shared skills** from the agent's `skills/` folder and any global folder
  listed in `settings.skills` (such as `["~/.agents/skills"]`), exposed both as
  MCP resources (`chloe://skills/<name>`) and as `chloeListSkills` and
  `chloeReadSkill` tools.
- **Routines** on the agent, exposed as `chloeListRoutines` and
  `chloeRunRoutine`.

To expose only a subset of tools to a given tool or project, pass
`--tools name1,name2` to `chloe mcp` (or `?tools=name1,name2` on the HTTP URL).
