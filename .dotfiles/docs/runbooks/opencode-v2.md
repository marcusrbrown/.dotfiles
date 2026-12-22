---
title: "OpenCode v2 — Runbook"
audience: Dotfiles owner
---

# OpenCode v2 — Runbook

OpenCode v2 runs directly from mise on the standard XDG paths. There is no wrapper, sandbox `HOME` or second
binary: `opencode` is the `@opencode/cli` package, and the v1 `harness` install is gone.

## Install

`.config/mise/config.toml` pins the package exactly:

```toml
"npm:@opencode/cli" = { version = "2.6.6", bun_args = "--trust", allow_builds = ["@opencode/cli"] }
```

`@opencode/cli` fetches its native binary in an install script. The mise npm backend skips dependency install
scripts, which leaves a ~230-byte stub that exits 1. `bun_args = "--trust"` covers the Bun installer this config
selects (`[settings.npm] bun = true`); `allow_builds` covers the aube, npm and pnpm installers. Keep both.

On a machine that still has v1 data, move it out of `~/.local/share/opencode` before anything else. Run the
steps in this order: move the data, then `mise install`, then run `opencode`. v2 converts a v1-schema
`opencode.db` at its default path in place on first start.

Check an install:

```sh
ls -lL "$(mise which opencode)"    # ~236 MB, not ~230 bytes
opencode --version                 # the pin
opencode debug paths               # the standard paths below
```

Renovate opens the PR for a new pin. It never automerges `@opencode/cli` or the plugin pins in `opencode.json`:
the runtime and its plugins are tested as a set. After merging, quit every OpenCode process, then `mise install`
and run the three checks above.

## Paths

| What          | Path                                                                                                                                    |
| ------------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| Config        | `~/.config/opencode/` (`opencode.json`, `cli.json`, `systematic.jsonc`, `AGENTS.md`, `commands/`, `skills/`, `orchestrator-routing.md`) |
| Plugin config | `~/.config/cortexkit/` (`aft.jsonc`, `magic-context.jsonc`)                                                                             |
| Data          | `~/.local/share/opencode/` (`opencode.db`, `log/`, `tool-output/`)                                                                      |
| State         | `~/.local/state/opencode/`                                                                                                              |
| Cache         | `~/.cache/opencode/` (plugin installs under `npm/`)                                                                                     |

Plugin storage, with no override variable set:

| Plugin                    | Storage                                                                              |
| ------------------------- | ------------------------------------------------------------------------------------ |
| `opencode-magic-context`  | `~/.local/share/cortexkit/magic-context/context.db`                                  |
| `aft-opencode`            | `~/.local/share/cortexkit/aft/`                                                      |
| `opencode-anthropic-auth` | `~/.local/state/cortexkit/anthropic-auth/opencode/`; pool settings beside the config |
| `opencode-openai-auth`    | `~/.local/state/cortexkit/openai-auth/opencode/`; account files beside the config    |

The `opencode` folder name is the plain name for the home-default config folder. Any other config folder gets
`opencode-<first 16 hex digits of sha256(realpath(config folder))>`, and the state records the folder it belongs to,
so moving or renaming the config folder strands that state.

Provider credentials live in the `credential` table of `opencode.db`.

## What is tracked

- `.config/opencode/` and `.config/cortexkit/` — everything above except credentials, auth state and `*.local.jsonc`.
  Plugins that rewrite their own config edit the file in place; review the diff before committing.
- `.config/mise/config.toml` — the pin. `.config/bash/exports` — the `OPENCODE_*` environment, including
  `OPENCODE_DISABLE_MODELS_FETCH=1` and `OPENCODE_DISABLE_CLAUDE_CODE=1`. Updates are off through
  `"update": "disable"` in `opencode.json`; 2.4.5 and later ignore `OPENCODE_DISABLE_AUTOUPDATE`.

## Untracked files you create

- `~/.config/infra/context7.token` — the Context7 API key, mode 600, read by `{file:...}` in `opencode.json`:

  ```sh
  umask 077
  mkdir -p ~/.config/infra
  sed -n -E 's/^(export[[:space:]]+)?CONTEXT7_API_KEY=//p' ~/.env | tail -n 1 | tr -d "\"'\r\n" > ~/.config/infra/context7.token
  ```

- `~/.config/infra/traces-reader-workstation.token` — the reader token for the two traces MCP servers.
- `~/.config/opencode/systematic.local.jsonc` — local Systematic overrides.

## Rules

- Quit every OpenCode process before changing the pin or moving any of the paths above.
- Snapshots stay off (`snapshots: false`).
- `experimental.part_rows` stays `false`: it keeps a downgrade to 2.3.2 from duplicating message content.
- Pinning back to an earlier 2.x keeps the database usable, but the 2.4.5 migrations are not purely additive:
  blobs migrated or written under 2.4.5 or later return `BlobNotFoundError` on 2.4.3 or earlier until you move
  forward again.
- The 2.5.0 migrations only add tables (`artifact`, `codemode_repl*`), and 2.4.5 opens a 2.5.0 database. Artifacts
  created under 2.5.0 are not visible on 2.4.5. Pinning back past 2.4.5 also hits the blob rule above.
- The four migrations between 2.5.1 and 2.6.6 only add tables and columns, and 2.5.1 opens a 2.6.6 database. Images
  stored under 2.6.6 are untested on 2.5.1.
- Start one OpenCode process first after an update. Two processes that start together can both run a pending migration,
  and one of them exits.
- `-opencode.provider.claude-context-caps` in `plugins` keeps the full Claude context window. Without it OpenCode 2.6
  caps Claude models at 432,000 tokens, and Magic Context compacts at a percentage of that cap.
- v2 loads project config: the repo's `opencode.json`, `.opencode/`, instructions and the root `AGENTS.md`.
  Global `policies` still restrict providers; project permission rules can override global ones. File-path
  plugins (`./src/index.ts`) are dropped and never load.
