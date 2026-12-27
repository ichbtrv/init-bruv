---
description: init commits only in a repo without commits, on its main protected branch, and never takes what the developer had staged.
issue: none
status: accepted
last_updated: 2026-12-24
---

# 0011. Commit only in a new repo

## Context

A new project needs a first commit on `main`. Leaving that commit to the user put it on a feature branch, which then became the repo's first and, on GitHub, default branch, so `main` never existed. In a repo with history, a commit is the developer's to make. This decision was already in force. It was moved here from the architecture page.

## Decision

- **`init` commits only in a repo with no commits.** The commit goes on the first protected branch, or on the protected branch `HEAD` already names. It moves an unborn `HEAD` there if needed.
- **In a repo with history it commits nothing,** not even when the agent made the first commit. The report suggests a command instead. A local branch counts as history, also when `HEAD` names an empty one.
- **Staged changes stay staged, out of every commit.** If the plan would change a file that has staged changes, `init` stops before writing and names it, in both modes, because no commit could keep the two apart.
- **A new repo gets a starter `.gitignore`** in that commit, so the next `git add .` can't commit `.env` or `node_modules/`. Its entries are the same for every stack.
- **The GitHub repo is the only outward-facing operation, and comes last.** It is private. It defaults to yes on the setup page and no under `--yes`, so a script or agent never creates a remote repo it didn't ask for.

## Boundaries and invariants

- The commit holds the files `init` wrote and those the agent created, never files the user had before. A `.gitignore` they already had stays out too, and the plan says so.
- Each commit, made or suggested, names its files after `--`, because a plain `git commit` takes the whole index. Names git would read as a pattern are marked literal.
- A staged conflict includes a staged deletion of a file `init` would create, a staged file where it needs a folder, and, for the init commit, a hook that is up to date on disk but staged with other content.
- If git can't list the staged files, `init` fails instead of assuming there are none.
- `init` stages with `git add -f`, because an outside skill can hold a path the starter `.gitignore` covers, such as `dist/`. It names only files from the confirmed plan and ones the agent created that aren't ignored.
- The GitHub repo is skipped when the run stopped before the planned commit, so an unfinished setup is never published, and when `origin` already exists.
- `init` pushes only the commit it just made, so `main` is on GitHub, and its default branch, before any other branch exists. In a repo with history it never pushes.
- `pre-push` allows one push to a protected branch: creating it on the remote with a single root commit. Every other push to it is blocked, deletion included.

## Alternatives

- **Leave the first commit to the user:** see Context.
- **Commit the whole index:** it would take changes the developer staged for something else.

## Consequences

- A failing `gh` leaves the files and the init commit in place.
- An existing repo with more history has no exception in `pre-push`. A human who has to push its protected branch for the first time uses `--no-verify` once.

When the commit happens, and what an agent has to do with it, is in [ADR 0003](./0003-commit-after-the-agent.md).
