---
description: When to record an architecture decision, and the format to use.
---

# Architecture decision records

An ADR records a decision with lasting consequences: what forced it, what was decided, and what it rules out. Write it before the work starts, so the decision can still change.

Write one for a choice that is expensive to undo, or that a maintainer would later question. Skip it for a bug fix, a refactor, or a choice you can reverse in one pull request.

## Writing one

1. Copy the template into `NNNN-title.md`, numbered in order: `0001-use-sqlite-for-local-state.md`.
2. Set `status: proposed`, and link the issue where the decision is discussed.
3. Add the ADR to [Records](#records).
4. Ask the developer to accept it. Then set `status: accepted` and start building.

```md
---
description: One sentence that says what was decided.
issue: https://github.com/owner/repo/issues/12
status: proposed
last_updated: 2026-01-31
---

# NNNN. Title

## Context

What forces a decision now, and the constraints on it.

## Decision

What we chose, described from the outside: the API, format or behavior others rely on.

## Boundaries and invariants

Which component owns what, how data moves between them, and what must always hold.

## Alternatives

Each serious option, and the reason it lost.

## Consequences

What gets easier, what gets harder, and what this rules out.
```

| Field | Value |
| --- | --- |
| `issue` | A link to the discussion, or `none` |
| `status` | `proposed`, `accepted`, `rejected`, or `superseded by NNNN` |
| `last_updated` | The date of the last change, as `YYYY-MM-DD` |

- Keep it to one page. Add a small diagram when it shows the data flow better than text.
- Leave out task lists and implementation detail. Those belong in the issue and the code.
- Don't rewrite an accepted ADR to say something else. Write a new one, and set the old one to `superseded by NNNN`.

## Records

- [0001. Add skills from outside](./0001-add-skills-from-outside.md): accepted
- [0002. Own the references folder](./0002-own-the-references-folder.md): accepted
- [0003. Commit after the agent](./0003-commit-after-the-agent.md): accepted
- [0004. Print the plan as JSON](./0004-print-the-plan-as-json.md): accepted
- [0010. Own only the hooks](./0010-own-only-the-hooks.md): accepted
- [0011. Commit only in a new repo](./0011-commit-only-in-a-new-repo.md): accepted
- [0012. Let an agent fill the docs before the first commit](./0012-agent-fills-the-docs.md): accepted
- [0013. Bake the settings into the hooks](./0013-bake-settings-into-the-hooks.md): accepted
- [0014. Layer config files the developer owns](./0014-layer-the-config.md): accepted
- [0015. Compare reference sources by the repo they lead to](./0015-compare-reference-sources.md): accepted
- [0016. Hand over the GitHub files](./0016-hand-over-the-github-files.md): accepted
- [0017. Keep rules out of skills](./0017-keep-rules-out-of-skills.md): accepted
- [0018. Report only drift that git proves](./0018-report-only-proven-drift.md): accepted
- [0019. Rename the CLI to init-bruv](./0019-rename-to-init-bruv.md): accepted
- [0020. Create labels without a workflow when CI is off](./0020-create-labels-without-a-workflow.md): accepted
- [0021. Run the CI checks before a push](./0021-run-checks-before-a-push.md): accepted
- [0022. Commit the setup on request in a repo with history](./0022-commit-setup-on-request.md): accepted
- [0023. Split src into layers](./0023-split-src-into-layers.md): accepted
- [0024. Rename safety-bugs to regressions](./0024-rename-to-regressions.md): accepted
- [0025. Commit the setup on a new branch](./0025-commit-on-a-new-branch.md): accepted

0010 to 0018 record decisions that were already in force when they were written down.
