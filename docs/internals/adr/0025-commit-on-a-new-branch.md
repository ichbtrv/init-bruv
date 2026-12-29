---
description: The setup page offers to commit the setup in a repo with history, on a new branch when the current one is protected.
issue: https://github.com/ichbtrv/init-bruv/issues/5
status: accepted
last_updated: 2026-12-28
---

# 0025. Commit the setup on a new branch

## Context

In a repo with history `init` commits only with `--commit` ([ADR 0022](./0022-commit-setup-on-request.md)). The setup page never mentions that, so it looks as if the commit failed. The flag alone often doesn't help: people run `init` on `main`, which is protected, and the run stops.

## Decision

The setup page gets a "Commit the setup" option, shown only in a repo with history.

- **Off by default.** The commit stays the developer's choice ([ADR 0011](./0011-commit-only-in-a-new-repo.md)). When it is off, `init` commits nothing and prints the commands, as today.
- **Unprotected branch: commit there,** as `--commit` does.
- **Protected branch: create `chore/init-bruv` and commit on it.** The option names the branch, and the plan shows the branch and the commit before anything is written.
- **`--commit` alone still stops on a protected branch.** The new flag `--commit-branch` allows the new branch, and is an error without `--commit`. On an unprotected branch it changes nothing.
- **`chore/init-bruv` already exists: stop before writing anything,** and name the branch. It may hold the developer's work.

Neither the option nor the flag has a config key, because the choice belongs to one run.

### What it replaces

When accepted, this replaces one rule in ADR 0022: "`init` never bypasses a hook, creates a branch or pushes in a repo with history". It may now create this one branch, when asked. The rest of that ADR stays in force, so it stays `accepted`.

## Boundaries and invariants

- Planning decides the branch, and Finalize creates it just before the commit. A run that stops earlier leaves the developer on their own branch.
- Finalize still checks that the branch and `HEAD` are the ones the plan saw. It creates the branch from that `HEAD`, and never switches to, moves or deletes an existing one.
- A detached `HEAD` or a merge in progress still stops the run.
- `init` still never bypasses a hook or pushes in a repo with history.

## Alternatives

- **On by default:** fewer steps, but it commits for someone who only accepted the defaults.
- **`--commit` creates the branch itself:** no second flag, but a script that relies on the stop would end up on another branch.
- **Reuse an existing `chore/init-bruv`, or add a number:** the first commits on top of work we didn't make, and the second leaves branches nobody asked for.
- **Only explain it on the setup page:** smaller, but the developer still runs the commands by hand.

## Consequences

- Running `init` on `main` can end in a commit ready for a pull request.
- After it, the developer is on `chore/init-bruv`, not on the branch they started from.
- If a hook rejects the commit, the new branch stays, with the setup files uncommitted. The report prints the command to retry.
- A second run needs the first branch merged and deleted, or a switch to another branch.
