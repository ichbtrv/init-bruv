---
description: The hooks carry their own settings and version, and the commit rules are defined once.
issue: none
status: accepted
last_updated: 2026-12-24
---

# 0013. Bake the settings into the hooks

## Context

The hooks run for teammates and in CI, where this CLI and its config may not exist. This decision was already in force. It was moved here from the architecture page.

## Decision

- **Settings are written into the scripts,** such as `PROTECTED="main master"`. They aren't kept in git config, because the hooks are committed and git config is not. A run without `--protected` reads the branches back from the hook.
- **Each script carries `HOOKS_VERSION` in its header,** which is how `doctor` tells old hooks from new ones.
- **The commit rules are defined once,** in [`rules.ts`](../../../src/domain/rules/rules.ts): the pattern, the types and the subject length. The pattern is a POSIX ERE that is also valid JavaScript, so the hook and the unit tests use the same one.

## Boundaries and invariants

- `rules.ts` owns the format: the values substituted into the hooks and the parsers that read them back, side by side so they can't drift.
- The hooks, `run-checks` and `check-secrets` are POSIX `sh` and need nothing beyond `git`, `grep` and `sed`, because they run in any target project. Checks that need Node are separate ([Checks](../04_checks.md)).
- `init` writes `.githooks/.gitattributes` once (`* text eol=lf`), so a Windows checkout with `core.autocrlf` can't put CRLF in a shebang.

## Alternatives

- **Read the settings from config at commit time:** a teammate without the CLI would get no checks.
- **Add the line ending rule to the root `.gitattributes`:** that file is the user's.

## Consequences

- A config change reaches the hooks only when `init` runs again. `doctor` reports the difference.
- Whoever changes a hook template has to bump `HOOKS_VERSION`.
