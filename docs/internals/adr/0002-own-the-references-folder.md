---
description: The tool owns everything in .references/ and may replace it, and nothing outside it.
issue: none
status: accepted
last_updated: 2026-12-24
---

# 0002. Own the references folder

## Context

`refs` has always rewritten `.gitignore`, `.ignore` and `README.md` in `.references/`, but nothing said so. A developer who kept a file there lost it without warning. Replacing a clone when its source changes also discards edits made inside it, so ownership has to be clear first.

## Decision

- The tool owns everything in `.references/` and may replace it. The generated `README.md` there and the user docs say so.
- `refs --dry-run` lists each of the tool's own files in the folder that it would write or replace, next to the references.

## Boundaries and invariants

- The rule stops at the folder. `refs` writes nothing outside it, and a symlink inside it is replaced, never followed.
- Everything in the folder can be rebuilt from the config and its sources, so it is never committed.
- `init` doesn't touch the folder. Its files elsewhere stay human-owned after creation, apart from the hooks and checks.

## Alternatives

- **Skip files that exist, as `init` does:** a stale `README.md` would list the wrong sources, and a foreign `.gitignore` could let copies of other repos be committed.
- **Mark each managed file with a header, as the hooks do:** it can't cover the copied repos, which are most of the folder.

## Consequences

- Sync can replace a reference without asking.
- A developer's own file or edit in `.references/` can be lost, so it has to live somewhere else.
