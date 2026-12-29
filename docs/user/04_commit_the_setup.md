---
description: How to let init commit its files in a repo with history, on which branch, and what stops it.
related:
  - docs/user/README.md
---

# Committing the setup

In a repo that already has commits, `init` leaves the commit to you unless you ask for it. Turn on "Commit the setup" on the setup page, or use the flags. It is off by default, and has no config key.

| You are on | "Commit the setup" | `--commit` | `--commit --commit-branch` |
| --- | --- | --- | --- |
| an unprotected branch | commits there | commits there | commits there |
| a protected branch, such as `main` | commits on a new branch, `chore/init-bruv` | stops before writing anything | commits on a new branch, `chore/init-bruv` |

- **The plan shows the branch and the commit first.** The branch is created just before the commit, and you are on it afterwards.
- **If `chore/init-bruv` already exists,** `init` stops before writing anything, because the branch may hold your work. Merge and delete it, or switch to an unprotected branch.
- **If a hook rejects the commit,** you stay on the new branch with the files uncommitted. Fix the cause and run the command in the report.
- **If the agent fails, is interrupted, commits or switches branches,** `init` creates no branch and commits nothing.

`--commit-message` sets the message. It and `--commit-branch` are errors without `--commit`. `init` never pushes this commit.
