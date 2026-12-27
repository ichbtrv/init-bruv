---
description: With --commit, init also commits its setup files in a repo with history, on the current unprotected branch.
issue: none
status: accepted
last_updated: 2026-12-26
---

# 0022. Commit the setup on request in a repo with history

## Context

In a repo with history `init` commits nothing, because that commit is the developer's to make ([ADR 0011](./0011-commit-only-in-a-new-repo.md)). A script or agent that wants it has to find the suggested command in the report and run it. An explicit flag is the developer making that choice.

## Decision

`--commit` makes Finalize commit the setup files in a repo with history. Without it nothing changes, and a new repo gets its first commit either way. It belongs to one run, so it has no config key.

- **Protected branch: stop before writing anything,** and say to switch branches first. The same goes for a detached `HEAD`, where the commit would be on no branch, and for a merge in progress, where git refuses to commit only some files. This holds even when our hooks don't run.
- **Failed agent: no commit in a repo with history.** An interrupted one stops it too. A new repo stays as it is and commits.
- **Checks when our hooks don't run: Finalize doesn't run them itself.** Git runs whatever hooks the project has, and the report says that ours didn't check the commit.
- **Index: stage and commit as today, and unstage the same files if the commit fails.** No temporary index.
- **`--commit-message` replaces the message of the commit `init` makes,** in a new repo too. It is checked against the commit rules before anything is written, and is an error without `--commit`.

### What it replaces

When accepted, this replaces one rule in each of three records. The rest of each stays in force, so they stay `accepted`:

- [ADR 0011](./0011-commit-only-in-a-new-repo.md): "In a repo with history it commits nothing". Now only without `--commit`.
- [ADR 0003](./0003-commit-after-the-agent.md): "Finalize commits only in a repo without commits". The same exception.
- [ADR 0012](./0012-agent-fills-the-docs.md): "A failed or missing agent doesn't stop the commit". Now only in a new repo.

## Boundaries and invariants

- The commit holds what `init` wrote and what the agent created or changed. Files with the developer's uncommitted work stay out, as in ADR 0003.
- `init` commits only if the branch and `HEAD` are still the ones the plan saw. If the agent switched or committed, it suggests the command instead.
- `init` never bypasses a hook, creates a branch or pushes in a repo with history.
- Unstaging is exact because a planned file with staged changes already stops the run, and a file the developer had staged stays out. So every committed file matched `HEAD` in the index before.
- `--dry-run` and `--json` show the commit, and the reason when a real run would stop.

## Alternatives

- **Protected branch: write the files and let the hook reject the commit.** It leaves a half-done run for a problem known at the start, and a project's own hooks may let the commit through.
- **Failed agent: commit in both.** One rule, but the caller asked for a finished setup. A new repo differs because its first commit is what creates `main`.
- **Run our checks in Finalize:** a secret an agent wrote would be caught, but a commit by hand in that project isn't checked either. Whoever wants the checks adds the lines `init` prints to call our hooks.
- **A temporary index (`GIT_INDEX_FILE`):** a killed run would leave the real index alone. But after a successful commit the real index still holds the old versions and has to be updated anyway, and the first commit would work differently.

## Consequences

- A script gets one commit, or an exit code of `1` and a command to retry.
- If `init` is killed while a hook runs, the setup files stay staged.
- After a rejected commit, running `init --commit` again leaves the docs out, because by then they exist and are the developer's. The printed command is the way to retry.
- What anyone else changes during the agent's session counts as the agent's and is committed too, a known [limit](../../operations/01_failure_modes.md#what-the-agent-changed-is-wrong-or-incomplete).
