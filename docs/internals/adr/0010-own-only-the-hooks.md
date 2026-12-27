---
description: init replaces only the hooks and checks it wrote; every other path and resource it touches is the developer's.
issue: none
status: accepted
last_updated: 2026-12-24
---

# 0010. Own only the hooks

## Context

`init` runs in repos that already have files of their own, and has to be safe to run again. This decision was already in force. It was moved here from the architecture page.

## Decision

- Every path and resource in a plan has one owner label, decided in one place, [`ownership.ts`](../../../src/domain/rules/ownership.ts). The label decides whether a run may replace it.
- **Human-owned files are created once, then never touched.** A file that appears between planning and applying isn't overwritten either.
- **The hooks and the check scripts beside them are the only managed files `init` writes.** It rewrites one that differs from what it would write, or that lost its executable bit. A file at that path without the `managed by ichbtrv-init` header is the developer's own, so it is skipped and reported.
- **Operations on more than files are `human` too.** The repo, its branches, index and history, its git config and its GitHub repo are the developer's, so `init` only adds what is missing.

## Boundaries and invariants

- The commit names paths that already have their own label in the plan. An agent step is `human` because the docs it fills are: `init` itself never edits them. A warning touches nothing, so it has no label.
- An update of a path that is neither `managed` nor `generated` doesn't compile.
- Only `refs` writes the other place the tool owns, `.references/` ([ADR 0002](./0002-own-the-references-folder.md)).

## Alternatives

- **Overwrite or merge a file that exists:** it can lose the developer's work, so `init` skips the file and reports it.
- **Treat every file at a hook's path as ours:** it would replace a hook the developer wrote.

## Consequences

- Running `init` again is safe, and it is how a project gets newer hooks.
- A better template never reaches a project that already has the file.
