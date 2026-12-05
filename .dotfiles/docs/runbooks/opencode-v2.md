---
title: "OpenCode v2 — Runbook"
audience: Dotfiles owner
---

# OpenCode v2 — Runbook

## Commands

| Command              | Runs                                                   | Config / data                                                            |
| -------------------- | ------------------------------------------------------ | ------------------------------------------------------------------------ |
| `opencode`           | OpenCode **v2** via `~/.config/opencode2/bin/opencode` | tracked `~/.config/opencode2/` → `~/.local/opt/opencode2-pilot/profile/` |
| `opencode2`          | same wrapper, explicit name                            | same                                                                     |
| `harness`            | OpenCode **v1** (`@fro.bot/harness`, mise-pinned)      | `~/.config/opencode/`, `~/.local/share/opencode/`                        |
| mise `opencode` shim | v1, shadowed by the `PATH` entry below                 | —                                                                        |

The launcher supports Apple Silicon macOS only: it hardcodes the `/opt/homebrew` prefix.

`~/.config/opencode2/bin` is first on `PATH` (macOS only), ahead of the mise shims and tool paths. It holds only
`opencode` and `opencode2`. Three places keep it first: `_.path` in `.config/mise/config.toml` (without it,
`mise activate` puts the v1 harness install dir, which also ships an `opencode` bin, ahead of it),
`.config/zsh/.zshenv`, and `.config/bash/exports`. `harness` resolves its native binary itself and ignores bare
`opencode` on `PATH`.

Tooling that reads the v1 database needs `harness`: `mise run opencode:doctor` (spawns `harness`, never bare
`opencode`), `opencode:cache-plateau`, `distill`. The `dotfiles-opencode` alias runs `harness`.

## What is tracked

- `.config/opencode2/opencode/`, `.config/opencode2/cortexkit/` — v2 config (`opencode.json`,
  `systematic.jsonc`, `cli.json`, `aft.jsonc`, `magic-context.jsonc`), shaped like `profile/config/`.
- `AGENTS.md`, `commands/` and `skills/` are shared with v1: the launcher copies them from `~/.config/opencode/`
  and deletes profile files that no longer exist there. `orchestrator-routing.md` is shared too, but lands at
  `~/.o2h/.config/opencode/orchestrator-routing.md`: Systematic resolves `orchestrator_routing_file` against the
  sandbox `$HOME` (`~/`) or an absolute path, never against the config directory. Nothing else of v1's is read.
- `.config/opencode2/package.json` + `package-lock.json` — the exact `@opencode/cli` pin. Renovate watches it
  (no automerge). `allowScripts` in `package.json` approves that one package's install script; npm 12 skips every
  dependency install script that is not approved.
- `.config/opencode2/lib/run.sh` — the `env -i` sandbox launcher. `bin/opencode2` picks the workdir.

Config is **copied** into the profile at launch when content differs, so plugins that rewrite their config edit the
profile copy, never a tracked file. The next launch restores the tracked content: change config in the tracked file.
Auth, plugin state and `*.local.jsonc` in the profile are never touched.

The npm install and `profile/` under `~/.local/opt/opencode2-pilot/` are not tracked. `package.json` and
`package-lock.json` there are copies of the tracked files, made by the update step below; `npm ci --prefix` reads
them. The launcher refuses to start when the installed `@opencode/cli` differs from the pin, or when its native
binary is a stub (the postinstall did not run; npm leaves a ~200-byte `opencode.exe` that exits 1).

## `~/.o2h`

`~/.o2h` is a symlink to `~/.local/opt/opencode2-pilot/profile/home`, created by the launcher. v2 runs with
`HOME=~/.o2h` because the Biome daemon socket (`$HOME/Library/Caches/dev.biomejs.biome/biome-daemon/…`) overflows
macOS's 103-byte socket path limit under the long profile path, which stops AFT's Biome LSP. The launcher only creates
or retargets a symlink; if `~/.o2h` is a real file or directory it aborts. Rollback removes it.

## Activate

```sh
git --git-dir=$HOME/.dotfiles --work-tree=$HOME fetch origin main
git --git-dir=$HOME/.dotfiles --work-tree=$HOME merge --ff-only origin/main

~/.config/opencode2/bin/opencode2 --version     # expect 2.4.5

exec zsh -l                                      # new PATH; or open a new terminal
command -v opencode                              # expect ~/.config/opencode2/bin/opencode
opencode --version                               # expect 2.4.5
harness --version                                # expect @fro.bot/harness base:1.19.5 ...
```

Stop any running v2 server first (`opencode2 service stop`). The previous `~/.local/bin/opencode2` and
`~/.local/opt/opencode2-pilot/run.sh` are shadowed and unused; remove them when convenient.

## Update the pin

Renovate opens the PR (no automerge). After merging it, reinstall. Stop any running v2 server first.

```sh
cp ~/.config/opencode2/package.json ~/.config/opencode2/package-lock.json ~/.local/opt/opencode2-pilot/
npm ci --prefix ~/.local/opt/opencode2-pilot
~/.config/opencode2/bin/opencode2 --version     # expect the new pin
```

The `cp` carries `allowScripts`, so `npm ci` runs the `@opencode/cli` postinstall that installs the native binary.
The entry is name-only (`"@opencode/cli": true`), so version bumps need no edit. Never use `--ignore-scripts` here.
If the launcher reports a stub binary, the copied `package.json` lacks `allowScripts`: re-run the two commands above.

To regenerate the lock after editing the pin, use a scratch directory named `opencode2` (npm takes the lock `name`
from the directory name) and copy both files back:

```sh
d=$(mktemp -d)/opencode2; mkdir "$d"; cp package.json package-lock.json "$d"/   # from the tracked dir
(cd "$d" && npm install --package-lock-only --ignore-scripts --save-exact @opencode/cli@<version>)
cp "$d"/package.json "$d"/package-lock.json .
```

## Pin back to an earlier 2.x

On a branch cut from a fresh `origin/main`, set `@opencode/cli` to the earlier version (the previous pin was `2.4.3`),
regenerate the lock (above), merge, then run the update commands. Change only the pin: reverting the whole update drops
`allowScripts`, and npm 12 then installs a stub binary.

Older 2.x binaries skip migrations they don't know, so the profile database stays usable after pinning back.
`experimental.part_rows: false` keeps 2.4 from writing the rows that make 2.3.2 duplicate message content.

The 2.4.5 migrations are not purely additive. `blob_hash` recreates `blob_v2` and hard-links each blob file under its
SHA-256 name, `blob_hash_cleanup` deletes the old ID-named files, and one `session_v2` index is replaced. Blobs migrated
or written under 2.4.5 or later return 404 `BlobNotFoundError` on 2.4.3 or earlier. The files stay on disk and are
readable again after moving forward. Sessions, messages and inline image attachments are unaffected.

## Roll back

Per command: run `harness` instead of `opencode`. v1 config, auth and data are untouched.

Current shell only:

```sh
path=(${path:#$HOME/.config/opencode2/bin}); hash -r   # opencode is the mise shim (v1) again
```

Permanent: revert the PR on a branch cut from a fresh `origin/main`, merge it, then:

```sh
[ -L ~/.o2h ] && rm ~/.o2h      # symlink only; the profile it points to is untouched
exec zsh -l
```

## Rules

- One v2 server at a time.
- Never open the same checkout in v1 and v2 at the same time.
- Snapshots stay off (`snapshots: false`).
- `experimental.part_rows` stays `false`: it keeps a downgrade to 2.3.2 from duplicating message content.
- v1 and v2 share no state: sessions, auth and `opencode.db` are separate.
- v2 loads project config like v1: repo `opencode.json`, `.opencode/`, instructions and the root `AGENTS.md`.
  - Global `policies` still restrict providers.
  - Project permission rules can override global ones.
  - File-path plugins (`./src/index.ts`) are dropped by v2 and never load.
