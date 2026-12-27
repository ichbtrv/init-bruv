---
description: init --json prints the plan of a headless run in a versioned format, and writes nothing.
issue: none
status: accepted
last_updated: 2026-12-24
---

# 0004. Print the plan as JSON

## Context

A plan was only text for people. An agent or a CI job had to parse it to check or compare what `init` would do. Once others read a format, changing it breaks them.

## Decision

`ichbtrv-init --json` prints the plan and writes nothing.

```json
{
  "formatVersion": 1,
  "operations": [
    { "kind": "create", "target": "AGENTS.md", "owner": "human", "sha256": "…", "executable": false },
    { "kind": "skip", "target": "README.md", "owner": "human", "reason": "exists" }
  ],
  "notes": [],
  "stagedConflicts": []
}
```

- **Every operation has `kind`, `target` and `owner`.** `owner` is one of the ownership labels in the [glossary](../00_glossary.md). The rest depends on the kind:

| `kind` | `target` | Also has |
| --- | --- | --- |
| `git-init` | `.` | `branch` |
| `git-branch` | the branch | |
| `git-config` | the setting | `value` |
| `create` | the path | `sha256`, `executable`, and `source` for an outside skill |
| `update` | the path | `sha256`, `executable` |
| `link` | the path | `linkTo`, relative to the link's folder |
| `skip` | the path | `reason` |
| `fill` | the agent | `hasContext` |
| `git-commit` | the branch | `message`, `paths` |
| `github-repo` | the repo's name | `description`, `push` |

- **It describes a run with `--yes`,** in a terminal too. The setup page's defaults depend on which agents are on `PATH`, and its answers can still change.
- **Exit code `0` means there is a plan on stdout.** Otherwise stdout is empty and the error is on stderr. Staged conflicts are part of the plan, so they don't fail it, though a real run would stop.
- **The version goes up** when a key or kind is removed, renamed or changes meaning. New keys and kinds don't raise it.

## Boundaries and invariants

- The same repo, git settings, config, flags, skill sources and CLI version give the same bytes. The JSON adds no time, no absolute path and no reason that depends on the machine. A path the developer put in a setting appears as written.
- What can't be read the same way twice is left out or stops the command. GitHub is never asked for the project's description, and an outside skill that can't be read is an error, though a real run goes on without it.
- No string shows the login in a URL, and the agent's context is only a yes or no.
- The JSON is output only. `init` never reads one back.

## Alternatives

- **File contents instead of a hash:** easier to review, but large, and it could print a private skill into a CI log. A hash is enough to compare plans, or to check a file after a run.
- **Print the operations as they are in the code:** no mapping to keep, but every refactor would change the format.
- **Describe the mode `init` would pick:** the same command would differ between a terminal and CI.
- **Exit `1` on staged conflicts, like `--dry-run`:** a script couldn't tell a plan with conflicts from no plan.

## Consequences

- Agents and CI can check a plan, or compare two of them.
- Without `--description`, a real run that takes it from GitHub writes files whose hashes differ from the plan's.
- An unnamed project's plan depends on its folder's name, as the files `init` writes do.
- A new CLI version can change hashes without changing the format version.
