---
description: Defaults come from a user file and a project file, which only an explicit command or save writes.
issue: none
status: accepted
last_updated: 2026-12-24
---

# 0014. Layer config files the developer owns

## Context

The same answers come up in every project, and some belong to one project. The files hold comments and choices of the developer's. This decision was already in force. It was moved here from the architecture page.

## Decision

- **Layers:** built-in defaults, then the user file (`$XDG_CONFIG_HOME/ichbtrv-init/config.yaml`, or under `~/.config`), the project file (`.ichbtrv-init.yaml`) and flags. A later layer replaces a value whole. References are the exception: they merge by name, so a project can replace one of the user's.
- **Config files are human-owned.** A missing one is skipped. The Config screen and `config set` or `unset` write only when the developer saves, and `init-user-config` creates a commented-out user file only when there is none. It is a command as well as a package script, so people who install the release have it too.
- **Installing changes no git or user config,** so there is no `prepare` or `postinstall` script.
- **A config error stops `init`, `refs` and `skills`** and names the file, the key and what was expected. A reference name used twice in one file is an error.

## Boundaries and invariants

- An edit changes only the keys that differ in the parsed YAML document, so comments survive. The result is parsed again before it is written, and a save is refused if the file has errors or changed since it was read.
- [`schema/config.json`](../../../schema/config.json) gives editors the same rules. The CLI never reads it. A test runs the same values through both and names the only differences allowed.
- Settings that live in the hooks have their own order of precedence, in [Checks](../04_checks.md).

## Alternatives

- **Remember CI commands in config:** the workflow file is the only record, so the two can't disagree ([ADR 0016](./0016-hand-over-the-github-files.md)).

## Consequences

- A new key needs a change to the validator, the schema and the test that compares them.
