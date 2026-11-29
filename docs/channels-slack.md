---
title: Slack
order: 6.02
under: channels
summary: Putting an agent on Slack, connected out with no public address: the two tokens, the scopes, and every option.
---

chloe connects out to Slack (Slack calls this Socket Mode), so nothing needs a
public address.

1. At api.slack.com/apps, choose Create New App, then From a manifest, pick the
   workspace and paste this, with the agent's name in place of `Agent`:

   ```yaml
   display_information:
     name: Agent
   features:
     bot_user:
       display_name: Agent
       always_online: true
     app_home:
       messages_tab_enabled: true
       messages_tab_read_only_enabled: false
   oauth_config:
     scopes:
       bot: [chat:write, im:history, channels:history, groups:history, mpim:history, channels:read, groups:read, users:read, files:read, reactions:write]
   settings:
     event_subscriptions:
       bot_events: [message.im, message.channels, message.groups, message.mpim]
     interactivity:
       is_enabled: true
     socket_mode_enabled: true
   ```

2. Under Basic Information, App-Level Tokens, generate a token with the
   `connections:write` scope: the app token, `xapp-...`. Then Install to
   Workspace, which makes the bot token, `xoxb-...`, under OAuth & Permissions.
3. On the dashboard's Channels page (`/agents/<id>/channels`), switch Slack on
   and paste both tokens. It writes them to `.env` as
   `CHLOE_AGENTS_<ID>_SLACK_BOT_TOKEN` and `CHLOE_AGENTS_<ID>_SLACK_APP_TOKEN`,
   names them in the config under `agents.<id>.slack`, and adds
   `slack: slackChannel({ allowFrom: [] })` to the agent's `channels`. An
   agent asked to put itself on Slack sends its owner this manifest and that
   page, and never asks for a token in a chat.
4. Send the app a direct message. It answers with your member id, like
   `U0123ABCD`. Put that in `allowFrom`. In a Slack channel, invite the bot
   first with `/invite @name`.

Besides the [options every channel takes](/docs/channels#options-they-share):

| Option | Default | What it controls |
|---|---|---|
| `allowFrom` | nobody | Slack member ids. |
| `inGroups` | `"when-addressed"` | In a Slack channel, answer only a mention or a reply in a thread the bot started. `"always"` answers every message from someone in `allowFrom`. |
| `uploadPolicy` | pictures, PDFs and text, up to 10 MB | As on [Telegram](/docs/channels-telegram). |
| `credentials` | the tokens in settings | `{ botToken, appToken }`. |

A message in a thread is answered in that thread, and each thread is its own
conversation. While the agent works, the message gets an eyes mark. Slack
answers `/something` itself unless the app declares it, so a job runs from a
slash command only once it is added under Slash Commands, named like the job
with `_` for `-`.

## Reading the workspace

The channel only sees messages written to the agent. To read the rest (past
conversations, threads, files, search), connect Slack's own MCP server with a
user token, which reads what the person who installed the app can read:

1. Add user scopes to the manifest, under `oauth_config.scopes`:
   `user: [channels:history, groups:history, im:history, mpim:history, channels:read, groups:read, im:read, mpim:read, search:read.public, search:read.private, search:read.im, search:read.mpim, search:read.files, search:read.users, users:read, files:read]`,
   and install the app again. The user token, `xoxp-...`, is then under
   OAuth & Permissions.
2. At `https://api.slack.com/apps/<app id>/app-assistant`, turn on MCP server
   access for the app. Until then the server answers "App is not enabled for
   Slack MCP server access".
3. Put the token in `.env` from the dashboard's Configuration page
   (`/configuration?key=CHLOE_AGENTS_<ID>_SLACK_USER_TOKEN`).
4. Import `mcpConnection` from `@chloejs/core/connections` and add one to
   the agent's `connections`. Set `name` to `"slack"`, `url` to
   `"https://mcp.slack.com/mcp"`, `token` to the environment variable from
   step 3, and `does` to `"Reads and searches the Slack workspace."`.

With only read scopes, Slack refuses its tools that send; list the read ones
in `tools` to keep them out of the agent's list.
