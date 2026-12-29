---
description: How to read a setup plan as JSON, and what the output does and doesn't promise.
related:
  - docs/user/README.md
---

# The plan as JSON

`init-bruv --json` prints what a run with `--yes` and the same flags would do, and writes nothing. It never prompts, in a terminal either.

| Key | Value |
| --- | --- |
| `formatVersion` | `1`; goes up when a key is removed or changes meaning, so ignore new ones |
| `operations` | the steps in order, each with `kind`, `target` (path, branch, git setting, repo or agent) and `owner` (a [label](./README.md#setting-up)) |
| `notes` | what the plan warns about |
| `linkConflicts` | symlinks `init` would have to write through; a run stops unless this is empty |
| `stagedConflicts` | files with staged changes in the way; a run stops unless this is empty |
| `commitConflicts` | why `--commit` can't commit here, such as a protected branch, or a `chore/init-bruv` that already exists; a run stops unless this is empty |

`create` and `update` carry a `sha256` instead of the content; `skip` has a `reason`. The exit code is `0` whenever there is a plan, conflicts included. Otherwise the error is on stderr and stdout is empty.

The same repo, config, flags and version give the same JSON. So it never asks GitHub for a description (pass `--description` if a real run would), and it fails if a chosen skill can't be read. A repo without a name in `package.json` or config uses its folder's name. Logins in URLs are left out.

The full format, with what each `kind` holds, is in [ADR 0004](../internals/adr/0004-print-the-plan-as-json.md). Newer than that page:

- The kind `github-labels`, with the repo's name as `target` and the label names in `labels`.
- `newBranchFrom` on a `git-commit`: the branch you are on, when the commit goes on a new branch. `target` is that new branch.
