---
description: The CLI is called init-bruv, and still reads the config files and hooks written under its former name.
issue: none
status: accepted
last_updated: 2026-12-26
---

# 0019. Rename the CLI to init-bruv

## Context

The CLI was called `ichbtrv-init`. That name is also in files outside this repo: config files, the header of every managed hook, and a git ref in synced references. Projects already set up have all of these.

## Decision

- **New name everywhere it is written:** the command, `.init-bruv.yaml`, `$XDG_CONFIG_HOME/init-bruv/config.yaml`, the hook header `managed by init-bruv`, and `refs/init-bruv/pinned`.
- **Former config files still work.** The CLI reads `.ichbtrv-init.yaml` and `ichbtrv-init/config.yaml` when there is no file with the new name, and saves changes to the file it read. It never moves or renames one.
- **Former hooks are still ours.** `init` rewrites a hook with the former header, which gives it the new one.

Accepted records before this one keep the former name.

## Boundaries and invariants

- When both names exist, only the new file is read. The two are never merged.

## Alternatives

- **Drop the former name:** `init` would skip the hooks of every existing project as the developer's own, and ignore their config without saying so.
- **Move the files automatically:** config files belong to the developer ([ADR 0014](./0014-layer-the-config.md)).

## Consequences

- Existing projects keep working, and get the new header at their next `init`.
- A reference pinned with `ref` shows as not at its pinned ref until the next `init-bruv refs`.
- The former name stays in the code that reads config and hooks.
