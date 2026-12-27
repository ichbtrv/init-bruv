---
description: An opt-in pushChecks setting runs the CI commands and the CI-only checks from pre-push, on the working tree.
issue: none
status: accepted
last_updated: 2026-12-26
---

# 0021. Run the CI checks before a push

## Context

Tests, the `orphans` and `samples` docs checks and the safety tests run only in CI. In a project without CI they never run, even when the developer turned them on. Running them from `pre-push` adds a setting to the config and the hook, and both are formats other projects rely on.

## Decision

- **The setting is `pushChecks`,** off by default, with the flag `--push-checks` and an answer on the setup page. It works with or without CI, and has the same order of precedence as `docsChecks` ([Checks](../04_checks.md)).
- **It reuses `ciCommands`.** `init` writes the commands into `pre-push` and reads them back on the next run. Their order becomes flag, project config, current hook, user config, detected commands.
- **`--ci-commands` turns CI on only when `pushChecks` is off.** Today it always does, so naming the commands for a push would add the workflow the developer didn't want.
- **The commands test the working tree, and a difference warns.** If it differs from a pushed commit, the hook names what differs and says the result may not hold for that commit. It still runs the commands, and a failure still blocks.
- **Order:** the protected branch check, the commands, then `orphans`, `samples` and the safety tests if they are on. The first failing command stops the push.
- **An orphan page blocks only if the push adds it.** Others are printed as a warning.

### What it replaces

When accepted, this replaces one rule: that the workflow is the only record of which commands run, in [ADR 0016](./0016-hand-over-the-github-files.md) and under Alternatives in [ADR 0014](./0014-layer-the-config.md). The workflow stays the record for CI, and the hook becomes the record for a push. The rest of both stays in force, so they stay `accepted`. The commands are baked in as [ADR 0013](./0013-bake-settings-into-the-hooks.md) requires.

## Boundaries and invariants

- `init` still never writes the commands to config, and never changes an existing workflow. The two records may differ, and `doctor` doesn't compare them.
- `rules.ts` owns how a command is written into the hook and read back. A command with quotes or `$` must come back unchanged.
- `run-checks` still decides which checks run. `pre-push` only tells it that this is a push.
- `orphans` reads the pushed commit, not the index. It compares it with the branch's old tip on the remote, or for a new branch, with where it left the remote's protected branch. With neither, every orphan counts as added.
- The commands can't read the hook's stdin, which holds the pushed refs. They also run without the `GIT_*` variables that point at this repo: from a linked worktree git sets `GIT_DIR`, and a test that creates its own repo would change this one.
- Without Node, a check that needs it fails the push, as with `--all`, because there may be no later run to catch it.
- A push that only deletes branches runs none of this.

## Alternatives

- **Name it `prePush`:** it reads as turning the hook on or off, but the protected branch check always runs.
- **A list of its own, such as `pushCommands`:** a clearer name, but most projects would keep the same commands twice.
- **Rename `ciCommands`:** clearer too, but it breaks existing config files.
- **Block when the working tree differs:** a pass would prove more, but unrelated work in progress would block every push. An agent may not stash that work, and `--no-verify` also skips the protected branch check.
- **Test the pushed commit in a temporary worktree:** exact, but it has no installed dependencies, and the hook can't know how to install them.

## Consequences

- An uncommitted change can still hide a failure. The warning is the only sign.
- Pushes get slower by the time the tests take. The first push of a repo `init` creates runs the commands too, so it fails if the dependencies aren't installed. The repo and the commit stay.
- `ciCommands` says CI for something that also runs locally. The setup page has to say so, and show the commands when either setting is on.
- It doesn't replace CI for a team: `--no-verify` skips it, and it tests one machine.
- `HOOKS_VERSION` goes up.
