---
title: Remote MCP Server Setup — Runbook
audience: Marcus + AI assistants in an OpenCode session
skill: ~/.agents/skills/probing-mcp-oauth/SKILL.md
scope: OpenCode remote (HTTP) MCP servers using OAuth
---

# Remote MCP Server Setup — Runbook

Procedure for adding an OAuth-protected remote MCP server to OpenCode, getting the
config right on the first attempt, and keeping credentials out of tracked files.

The core technique — probing a server's OAuth discovery chain before writing any
config — is documented as a reusable skill at
`~/.agents/skills/probing-mcp-oauth/SKILL.md`. This runbook is the machine-specific
companion: where files go on _this_ machine, how secrets are sourced, and the
results of servers already configured.

> **Tenant identifiers are placeholdered** (`<tenant>`, `<work-repo>`) throughout.
> This repo is public. See "Placement" below.

---

## Why probe instead of reading docs

Three servers were configured by probing first. In all three cases the probe beat
the documentation:

| Server    | What the docs implied                          | What probing established                                               |
| --------- | ---------------------------------------------- | ---------------------------------------------------------------------- |
| Aha!      | (setup docs describe a UI flow)                | RFC 7591 DCR available → config is a bare URL, zero setup              |
| Box       | Admin Console Integration Credentials required | A self-serve Developer Console app authenticates fine; no admin needed |
| Atlassian | research and older docs pointed at `/v1/mcp`   | Only `/v1/mcp/authv2` serves RFC 9728; `/v1/mcp` has no discovery      |

Vendor docs describe the _supported_ path, not the _minimum_ path, and they lag
endpoint changes. The metadata a server actually serves is authoritative.

---

## Procedure

Full technique and decision table: `~/.agents/skills/probing-mcp-oauth/SKILL.md`.
Short form:

```bash
BASE=https://mcp.example.com/v1/mcp

# 1. Expect 401 and read the discovery pointer
curl -s -D- -o /dev/null "$BASE" | grep -i 'www-authenticate'

# 2. Protected-resource metadata → authorization_servers, scopes_supported
curl -s "$(…resource_metadata URL from step 1…)" | jq

# 3. Authorization-server metadata → the decisive fields
curl -s "https://<as-host>/.well-known/oauth-authorization-server" | jq \
  '{registration_endpoint, client_id_metadata_document_supported, token_endpoint_auth_methods_supported, scopes_supported}'
```

Decision:

| `registration_endpoint` | `none` in auth methods | Config shape                                |
| ----------------------- | ---------------------- | ------------------------------------------- |
| present                 | yes                    | URL only — omit `oauth`, DCR self-registers |
| present                 | no                     | DCR, but a secret is still issued           |
| **absent**              | —                      | Pre-create an OAuth app; clientId + secret  |

OpenCode tries CIMD before DCR. With `client_id_metadata_document_supported: true`, `none` in the
auth methods and no `oauth.redirect_uri`, the URL alone works, whatever `registration_endpoint` says.

Always read `scopes_supported` before authorizing, and pin `oauth.scope` explicitly
when the server offers granular scopes. Servers that offer only a coarse scope give
you no way to reduce the grant later.

---

## Placement

`~/.config/opencode/opencode.json` is **tracked** and this repo is **public**. Never
put a work tenant URL or any credential in it.

| Location                                | Tracked?                | Use for                                  |
| --------------------------------------- | ----------------------- | ---------------------------------------- |
| `~/.config/opencode/opencode.json`      | **tracked, public**     | Vendor-neutral servers only              |
| `<work-repo>/.opencode/opencode.json`   | gitignored in that repo | Work servers — preferred                 |
| `~/.local/state/opencode/private.jsonc` | ignored by allowlist    | User-wide private, via `OPENCODE_CONFIG` |

The dotfiles allowlist opens `.config/`, so a new file there (`opencode.jsonc` included) is not
ignored: `git status` hides it here, but `git add -A` publishes it. `~/.local/…` is ignored.

The background service reads config, so set `OPENCODE_CONFIG` on the service, not in a terminal.
OpenCode 2.6.6 reads it, though the V2 docs do not list it. This stops the service and running work:

```sh
opencode service set env OPENCODE_CONFIG "$HOME/.local/state/opencode/private.jsonc"
```

Later layers win: global, `OPENCODE_CONFIG`, project `opencode.json(c)` (outermost first), then
`.opencode/`. Different `mcp.servers` names coexist; the same name replaces the whole server entry.

---

## Secrets

Use the first the server supports: OAuth (DCR or CIMD, nothing to store), then a `0600` file
outside the repo (`~/.config/infra/*.token` is ignored), then, for a local server, a Keychain read.

Never put a key in a shell startup file (`~/.zshrc.local` included), `opencode service set env`, the repo,
a config file or a command line. An environment key reaches every process started from there, agent shells
included, and a command line lands in history. `{env:VAR}` reads the service's environment, not your terminal's.

```zsh
(f=~/.config/infra/<service>.token; mkdir -pm 700 ~/.config/infra && touch $f && chmod 600 $f &&
 { printf 'Key: '; IFS= read -rs key; printf '%s' "$key" >| $f; echo; })
```

```jsonc
// API key header. A local server takes the {file:...} value in "environment".
"oauth": false, "headers": { "Authorization": "Bearer {file:~/.config/infra/<service>.token}" }
// Pre-registered OAuth client
"oauth": { "client_id": "<id>", "client_secret": "{file:~/.config/infra/<service>.token}",
  "redirect_uri": "http://127.0.0.1:19876/mcp/oauth/callback" }
```

Keychain: store with `security add-generic-password -U -s <item> -a "$USER" -w` (`-w` last
prompts). The prompt keeps only the first 128 characters and reports no error: put a longer key in a file. Command: `["sh", "-c", "<NAME>=$(security find-generic-password -s <item> -w) exec <server>"]`.

Check without printing the key: `ls -l <file>` shows `-rw-------`, `wc -c < <file>` is not `0`, nor exactly
`128` (a longer key the Keychain prompt cut).
Your own processes can still read the file or item; it is only kept out of their environment.

Remove an old export:

1. Store the key as above and change `{env:<NAME>}` to `{file:...}`. Keychain to file:
   `mkdir -pm 700 ~/.config/infra && touch <file> && chmod 600 <file> && security find-generic-password -s <item> -w | tr -d '\n' >| <file>`
2. Delete the export from `~/.zshrc.local`. Also run `opencode service unset env <NAME>` if set there.
3. Quit the terminal app (and tmux) and reopen it. `echo ${#<NAME>}` must print `0`.
4. Run `opencode service restart` there (it stops running work): the service inherits that shell.

---

## Authenticate

```bash
cd <work-repo>                 # config is project-scoped
opencode mcp auth <name>
opencode mcp list              # expect: connected
```

Run from the directory whose config defines the server.

---

## Configured servers

Config lives in `<work-repo>/.opencode/opencode.json` (gitignored).

| Name        | Endpoint                                  | Auth                          | Secrets       |
| ----------- | ----------------------------------------- | ----------------------------- | ------------- |
| `aha`       | `https://<tenant>.aha.io/api/v1/mcp`      | DCR, public client            | none          |
| `box`       | `https://mcp.box.com`                     | confidential, clientId+secret | client secret |
| `atlassian` | `https://mcp.atlassian.com/v1/mcp/authv2` | DCR, public client            | none          |

Per-server notes:

- **Aha!** — `scopes_supported` is `["full"]` only. Read-only is not a token property;
  it is an account-level toggle under Settings → Account → AI controls.
- **Box** — no DCR. Credentials from the **Developer Console** (`app.box.com/developers/console`),
  Custom App → User Authentication (OAuth 2.0), redirect URI
  `http://127.0.0.1:19876/mcp/oauth/callback` (set it as `oauth.redirect_uri`; it is not
  the default). The Admin Console path the docs describe is not required. Only scope used
  is `root_readwrite`; there is no read-only MCP scope. `ai.readwrite` is deliberately
  omitted so document content is not routed to external model providers.
- **Atlassian** — must be `/v1/mcp/authv2`. `/v1/sse` was sunset 2026-06-30 and
  `/v1/mcp` serves no discovery metadata. Scopes are granular and separable;
  Compass and TWG scopes are omitted as unused.

---

## Troubleshooting

| Symptom                                 | Cause                                                                |
| --------------------------------------- | -------------------------------------------------------------------- |
| `redirect_uri_mismatch`                 | App's registered URI ≠ `oauth.redirect_uri`, or that key is unset    |
| `invalid_client`                        | Wrong or empty client ID or secret — check the file with `wc -c`     |
| Consent succeeds, MCP still 401         | Server gates on an admin-minted client; app-level creds insufficient |
| "app not authorized" / "pending"        | Enterprise blocks unpublished apps; needs admin approval             |
| Connects but no auth actually happening | `{file:...}` resolved empty — a missing file raises no error         |
| Handshake never opens a browser         | Pinned callback port occupied, or DCR rejected                       |

A server reporting `connected` does **not** prove authentication succeeded. Some servers accept
anonymous requests and silently degrade to a free tier. Verify by calling a tool that requires identity.

---

## Adding another server

1. Probe (skill: `probing-mcp-oauth`) — five minutes, before writing anything.
2. Choose placement: work tenant → `<work-repo>/.opencode/opencode.json`.
3. If neither CIMD nor DCR: create the OAuth app and store the client secret as in "Secrets".
4. Pin `oauth.scope` from the server's advertised `scopes_supported`.
5. `opencode mcp auth <name>` → `opencode mcp list`.
6. Update the table above.
