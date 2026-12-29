---
description: How to run your tests and the CI-only checks before each push, and what to do when a push is blocked.
related:
  - docs/user/README.md
---

# Push checks

Turn on `pushChecks`, and `git push` first runs what otherwise runs only in CI. Use it in a project without CI, or to find a failure before CI does. It is off until you choose it: on the setup page, with `--push-checks`, or in config.

```sh
init-bruv --yes --push-checks --ci-commands "pnpm run typecheck, pnpm run test"
```

A push then runs these in order, and stops at the first step that fails:

1. **The protected branches,** as always. If one is in the push, nothing else runs.
2. **Your commands,** the same `ciCommands` as [in CI](./README.md#ci), each in a shell of its own at the root of the project.
3. **The checks that don't run at commit:** `orphans`, `samples` and the regression tests, each only if it is turned on. They need Node, and without it the push fails.

A push that only deletes branches runs none of this.

## Changing the commands

The commands are written into `.githooks/pre-push`, so your teammates need neither `init-bruv` nor its config. Once they are there, `init` keeps them. To change them, run `init` with `--ci-commands`, or set `ciCommands` in `.init-bruv.yaml` and run it again. Turning push checks off removes them from the hook.

With push checks on, `--ci-commands` doesn't add a CI workflow. Add `--ci` if you want both. A workflow you already have isn't changed.

## When a push is blocked

- **A command failed:** the output names it. Fix the cause and push again. If it can't find a package, install the project's dependencies first.
- **"The checks run on the working tree, which differs from what you push":** this is a warning. Your commands test the files on disk, so an uncommitted change can hide a failure or cause one. Commit it, or set it aside, to be sure of the result.
- **An orphan page:** link the page from another doc. Only pages that this push leaves without a link block it, compared with the branch on the remote, or for a new branch, with where it left the remote's protected branch. Older ones are listed as a warning.

It doesn't replace CI for a team: `git push --no-verify` skips it, and it tests one machine.

## Related

- [Setting up and configuring a project](./README.md)
