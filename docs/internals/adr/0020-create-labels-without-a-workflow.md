---
description: With CI off, the labels the issue templates use are created with gh instead of a workflow.
issue: none
status: accepted
last_updated: 2026-12-26
---

# 0020. Create labels without a workflow when CI is off

## Context

The issue templates name labels, so choosing them brings `labels.yml` ([ADR 0016](./0016-hand-over-the-github-files.md)). A developer who said no to CI then still gets a GitHub Actions workflow, which uses Actions minutes and shows as failed where Actions can't run.

The templates name only `bug`, `enhancement` and `prd`. The other labels in `labels.yml` belong to the `pr-size` and `stale-issues` workflows.

## Decision

- **With CI off, `issue-templates` alone no longer brings `labels.yml`.** Its labels are created with `gh label create`.
- **CI is off when the answer is no and the project has no `ci.yml` of its own.** The answer alone isn't enough: the setup page doesn't ask when that file exists, so it can be no in a project that uses Actions.
- **`init` creates the labels only in a GitHub repo it just created.** Otherwise the report prints the commands.
- **A chosen workflow that needs labels still brings `labels.yml`,** which creates all of them. `init` then neither runs nor prints label commands.
- **With CI on, nothing changes.**

### What it replaces

When accepted, this replaces one rule in each of two records. The rest of both stays in force, so they stay `accepted`:

- [ADR 0016](./0016-hand-over-the-github-files.md): labels "come with whatever uses them". They still do, but not always as a workflow.
- [ADR 0011](./0011-commit-only-in-a-new-repo.md): the GitHub repo "is the only outward-facing operation, and comes last". The labels come after it.

## Boundaries and invariants

- Creating the labels is an operation of its own in the plan, so the review page and `--json` show it before anything runs.
- Labels are created or printed only when `init` writes the issue templates in that run. A project that keeps its own templates gets neither.
- The names, colors and descriptions have one source, which the workflow and the `gh` commands share.
- In the repo it just created, `init` uses `--force`, because GitHub may have added labels with the same names. The printed commands leave it out, so they can't recolor a label the project already has. `gh` then reports that the label exists, and the others still run.
- If a label can't be created, the files, the commit and the repo stay. The report names the failure and prints the commands.

## Alternatives

- **Run `gh label create` in an existing GitHub repo too:** it saves a step, but changes a shared repo the developer only asked to add files to.
- **Drop the labels from the templates:** no `gh` needed, but issues arrive unsorted, also in projects with CI.
- **Only print the commands:** simpler, but a repo `init` creates would start with templates that name a missing label.

## Consequences

- Saying no to CI and choosing only templates leaves no file in `.github/workflows/`.
- Without CI, a label deleted later isn't restored by running a workflow again.
- In an existing GitHub repo, `prd` is missing until someone runs the printed command.
