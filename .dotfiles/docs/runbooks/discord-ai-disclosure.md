---
title: AI Disclosure — Fronomenal Discord Server
audience: Members and prospective members of the Fronomenal Discord server
last-updated: 2027-01-02
canonical-source: docs/runbooks/discord-ai-disclosure.md (this file)
publication-target: pinned message in a public-readable server channel (Unit 7)
related-plan: docs/plans/2026-05-18-001-feat-discord-server-revival-plan.md
related-brainstorm: docs/brainstorms/2026-05-18-discord-server-revival-requirements.md
---

# AI + Bot Disclosure — Fronomenal

This document is the canonical disclosure for AI and bot activity in the [Fronomenal Discord server](https://discord.com/channels/223846469327650816). It is reviewed and approved by the server owner (Marcus R. Brown).

This is the full notice. The message pinned in `#welcome` is a short summary that links here; both are kept in sync.

## TL;DR

- A bot named **`Fro Bot#4027`** operates in this server with elevated read access to message content and member roster.
- It is owned and controlled by Marcus. It does not transmit member data to third parties beyond the providers listed below.
- An **admin-agent path** exists where Marcus invokes the read-and-write tools of `Fro Bot` or `Fronomenal Bot` through an OpenCode session for one-shot server-admin tasks. The admin-agent has the same access surface as the bot it uses; what's different is the **invocation pattern** (ephemeral session, human-in-the-loop, not a persistent daemon).
- A **gateway daemon path** exists where `Fro Bot` runs all the time and answers mentions. It works only in channels Marcus has connected to a repository, and only for members with the role that allows it. Marcus can also read and continue its threads from his own dashboard.
- Conversations with the bot are **saved outside Discord** so that it can continue them later. In a thread, that includes other people's earlier messages. See [what the gateway stores](#through-the-gateway-daemon-path).
- A second bot, **`Fronomenal Bot`**, is used only by Marcus's own OpenCode sessions.

## Bots operating in the server

**`Fro Bot#4027`**

- Application ID: `1505811646956830781`
- Type: Discord application bot
- Role: `@Fro Bot` (managed)
- Owner: Marcus R. Brown

**`Fronomenal Bot`**

- Type: Discord application bot
- Permissions: view channels, read message history and send messages
- Owner: Marcus R. Brown
- Purpose: lets Marcus's OpenCode sessions read and post in the server under a separate identity from `Fro Bot`

No other bots are currently in the server. If additional bots are added, this disclosure will be updated before they join.

## Enabled privileged intents

Discord requires "privileged intents" to be explicitly granted by the bot owner. Each intent expands the data the bot sees beyond the public default. The intents currently enabled on `Fro Bot`'s application are listed below. `Fronomenal Bot` has the same two enabled, for the same admin-agent tools.

**`GUILD_MEMBERS` (Server Members)** — ✅ ON since 2026-05-18

- Exposes: Roster — usernames, IDs, join dates, role assignments. Same data any guild member sees in the member list UI.
- Why: Required by the chosen MCP server (`SaseQ/discord-mcp@v1.0.0`) — bot cannot start without it. This intent is part of the admin-agent path. The gateway daemon does not use it.

**`MessageContent`** — ✅ ON since 2026-05-18

- Exposes: The plain-text body of messages in any channel the bot can read.
- Why: Required to archive historic channel content during the Phase 0 audit (Unit 2 of the revival plan). Without it, Discord redacts the `content` field for bots. The gateway daemon uses it to read the earlier messages in a thread when someone mentions the bot there.

**`PRESENCE`** — ⛔ OFF

- Exposes: Per-member online status changes.
- Why: Not requested. Bot does not need to know who is online.

## Historical timing note

The first audit pull (Unit 2 of the server revival plan) ran on 2026-05-18 **before** this disclosure document was authored and pinned in the server. Justification: the server had only 2 members at that time (Marcus + `Fro Bot` owned by Marcus); no third party was exposed to bot-side processing during the gap. From the date this disclosure is pinned forward, no new privileged intent is enabled before the disclosure is updated and a new audit cycle would re-trigger this section.

## What the bot sees and stores

### Through the admin-agent path (this OpenCode session pattern)

- **Reads:** Channels, roles, members, integrations, webhooks, message history (text, attachments metadata, embeds) — limited to channels and content the bot has Discord permissions to see.
- **Stores locally:** During an audit cycle, the bot writes channel-content snapshots and structural metadata to a host-side directory outside the dotfiles repository (the path is documented in the admin-agent runbook). Archive files are mode `700`, not uploaded anywhere, and live only on Marcus's local machine. Archive contents: one markdown file per accessible channel plus structural raw JSON.
- **Retention:** Audit archives are kept for as long as they are useful for re-running the revival plan. After Phase 1 work is complete and no further audit-based revalidation is expected, archives are deleted. Currently no automated retention schedule; manual cleanup by Marcus.
- **Mutations:** The admin-agent uses Discord's write APIs (create/delete channels, create/edit/delete roles, assign roles, send messages) only when Marcus explicitly directs it in an OpenCode session. Each write operation is confirmed in the OpenCode permission flow before it executes. Irreversible actions (channel delete, role delete, member remove, bulk message delete) require typed confirmation per the admin-agent runbook's R15c discipline.

### Through the gateway daemon path

- **Starts work only when asked:** A member with the allowed role mentions the bot in a connected channel or in a thread there, or uses `/fro-bot dispatch`. Marcus can also start or continue a thread from his dashboard. His message is then posted in the thread under his GitHub login.
- **Reads:** The message that mentions it and, if that message is a reply, the message it replies to, whoever wrote it. When it has no saved conversation for a thread, such as the first time it is mentioned in one people were already using, it also reads that thread's earlier messages: up to the newest 100, and about 20,000 characters, whoever wrote them.
- **Reads attached files:** Up to 5 images and PDFs from the message that mentions it and the one it replies to (5 MB each, 15 MB together). Other files, and files in a thread's earlier messages, are listed with a link, and the bot can download them if it needs them.
- **Sends to an LLM provider:** Those messages with their senders' names, those images and PDFs, what it reads from other files, and files from the connected repository.
- **Stores:** The conversation, including the messages, images and PDFs it read and the content of other files it opened, in Marcus's own Amazon S3 storage. There is one saved file for each connected repository. Later mentions in that channel can look up earlier conversations.
- **`/fro-bot dispatch`:** Sends the text of the task to GitHub, where it runs as a GitHub Actions job on the connected repository. People who can see that repository's Actions runs may be able to read it.
- **GitHub:** When Marcus has turned on its GitHub access, a run can push branches, open pull requests and comment on GitHub as `fro-bot`. Much of that is public, and it can quote the conversation it came from.
- **Retention:** A conversation is removed once it has been unused for 30 days and is no longer among the repository's newest 50. Removal happens when the bot next runs for that repository, so conversations in a quiet channel can stay longer.
- **Mutations:** Limited to slash-command responses, mention-handler responses, and any explicitly-allowed automation. Policy is enforced in the gateway daemon's source code, separately from this disclosure.

## Third-party processors

The admin-agent path passes message content from the bot through the OpenCode session into LLM providers when Marcus's prompts mention channel content. As of the launch state (2026-05-18) the LLM providers reachable from Marcus's OpenCode setup are:

- **Anthropic** — current generation of Claude models
- **GitHub Copilot proxy** — current generation routed through Copilot (subset of Anthropic + OpenAI catalogs)
- **OpenAI** — current generation of GPT models direct via OpenAI API
- **OpenCode-Go** — current generation of DeepSeek + Moonshot models via OpenCode's hosted router

The gateway daemon sends conversations to Anthropic, OpenAI or OpenCode Go, depending on the model in use. For OpenCode Go it can use only models listed as zero data retention and no training.

**Amazon Web Services** stores the gateway's saved conversations (Amazon S3).

**GitHub** receives the tasks sent with `/fro-bot dispatch`, and what a run pushes or posts there.

Each provider's retention and training policy applies. Marcus does not enable training-on-input where the option is configurable. Members who do not want their messages potentially processed by any of the above should not post in channels Marcus can read (which is every public channel + any private channel the bot has been granted access to).

## Appeals + opt-out

- If you do not want your messages processed by the admin-agent or the gateway daemon, contact Marcus directly and ask him to revoke both bots' access to the channel(s) you post in. Per-channel permission overrides can deny a bot view access on specific channels.
- If you object to your data appearing in a Marcus-side archive that was already captured, contact Marcus and request deletion of that specific channel's archive file. Marcus will confirm deletion.
- If you want a conversation with the bot, or your messages in one, removed from the gateway's saved conversations, contact Marcus and name the channel or thread. This is done by hand, and can mean deleting every saved conversation for that repository. Marcus will confirm deletion.
- If a run has quoted you on GitHub, in a pull request or a comment, contact Marcus and ask him to remove it. Copies made while it was public can remain.
- If you object to the bot operating in the server at all, you can leave the server. Discord stops sending the bot events about you once you are no longer a member. Conversations already saved stay until they are removed as described above.

## Updates

- This document is updated whenever:
  - Privileged intents change
  - A new bot is added to the server
  - A new LLM provider becomes reachable from Marcus's OpenCode setup
  - The admin-agent's archive retention policy changes
  - What the gateway daemon reads, its LLM providers, or where and how long it saves conversations, change
- Updates land in the dotfiles repository first (`docs/runbooks/discord-ai-disclosure.md`) and propagate to the pinned server copy within 24 hours.
- Members are notified of material changes via a message in a public channel.

## Contact

Marcus R. Brown — `marcusrbrown` on Discord, GitHub, and most other platforms; `git@mrbro.dev` for the trust-and-safety-related concerns.
