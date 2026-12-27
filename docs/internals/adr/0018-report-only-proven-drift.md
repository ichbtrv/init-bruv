---
description: doctor calls a name stale only when git shows the project once had it, and fails only on what can't work.
issue: none
status: accepted
last_updated: 2026-12-24
---

# 0018. Report only drift that git proves

## Context

`doctor` looks for instructions that no longer match the repo, without an AI model. A false alarm teaches people to ignore it. This decision was already in force. It was moved here from the architecture page.

## Decision

- **A name in a doc or skill is stale only if git shows the project once had it.** One that never existed may be an example or belong to another project, so `doctor` says nothing. Deleted paths come from `git log`; scripts, packages, targets and MCP servers from every committed version of the file that declares them.
- **Tools that aren't on `PATH` are the exception.** Only `allowed-tools` and shell blocks in a skill count as naming one.
- **Drift in prose is a note. A dead link or a broken CI command is a failure.** A link and a CI step only work if their target exists. A name in prose may be deliberate, such as a page about what was replaced, and `PATH` differs per machine.
- **CI scripts are judged only when the command must be a script of the root `package.json`.** `yarn` and `bun` also run binaries, and `npm start` falls back to `server.js`. A step with `cd`, a working directory, a workspace flag or another repo's checkout uses another file. `--if-present` allows a script to be missing.
- **What needs a sync or a decision of the developer's is a note:** the state of references, local paths in project config, and open `TODO(maintainer)` items. So a fresh `init` passes. A config file with errors is a failure.

## Boundaries and invariants

- `doctor` only reads. Nothing found in a doc, workflow or skill is ever run.
- TODO counts and link checks skip HTML comments, code spans and code blocks, because templates quote `TODO(maintainer)` and example links in their instructions.
- ADRs and changelogs are skipped when looking for stale names, because they record the past.
- Docs-map globs are matched against tracked and untracked files that aren't ignored, and the default rules only cover script files the repo has. Otherwise a fresh, uncommitted `init` would fail its own `doctor`.

## Alternatives

- **Report every name that doesn't exist:** examples and other projects' names would drown the real findings.

## Consequences

- A shallow clone has little history, so it finds less.
