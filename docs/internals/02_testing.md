---
description: What to test, how to prove a fix, and which commands to run.
---

# Testing

## Commands

| Command | Use it for |
| --- | --- |
| `pnpm test` | The whole suite (vitest). It is small, so run all of it. `pnpm test test/plan.test.ts` runs one file. |
| `pnpm typecheck` | `tsc --noEmit` over `src/` and `test/`. Run it with the tests before handing back. |

CI runs both on Node 22 and 24, and the commit-time checks on every tracked file, for every pull request and push to `main`.

## What to test

- **Plan** ([`plan.test.ts`](../../test/plan.test.ts)): every create/skip/update decision, as data, with no filesystem.
- **Config schema** ([`config-schema.test.ts`](../../test/config-schema.test.ts)): the validator and the editor schema accept and reject the same values. A new key needs values there to compile, and a new schema rule needs one that breaks it.
- **Lifecycle** ([`lifecycle.test.ts`](../../test/lifecycle.test.ts)): both modes give the same files and commit, stand-in agents that stage, commit, switch branches, fail or are interrupted, requested commits that are rejected or ruled out, and file writes, git commands and pushes that fail partway. It needs no terminal.
- **Safe file writes** ([`safe-files.test.ts`](../../test/safe-files.test.ts)): symlinks and `..` paths that lead outside a temp repo, with everything outside compared before and after, and a replacement that fails partway.
- **Rules and hooks** ([`rules.test.ts`](../../test/rules.test.ts), [`hooks.test.ts`](../../test/hooks.test.ts), [`docs-map.test.ts`](../../test/docs-map.test.ts)): the commit pattern from TypeScript, and the real hook scripts run by `git commit` and `git push` in temp repos.
- **Existing hooks** ([`existing-hooks.test.ts`](../../test/existing-hooks.test.ts)): a developer's own hooks keep running after `init`, and following the printed lines runs both sets, each with its full input.
- **Docs checks** ([`check-docs.test.ts`](../../test/check-docs.test.ts)): the script run by real commits and by `run-checks --all`, including on a fresh `init` with every check on, so the templates can't break the rules they come with.
- **Push checks** ([`push-checks.test.ts`](../../test/push-checks.test.ts)): real pushes to a bare repo. The commands are free text in a shell script, so they are run by each shell at hand and read back.
- **Architecture checks** ([`check-architecture.test.ts`](../../test/check-architecture.test.ts)): rules, aliases and the shrinking baseline through real commits, and the import scanner on its own. This repo's own rules are in [`docs/architecture-rules`](../architecture-rules).
- **CI workflow** ([`ci.test.ts`](../../test/ci.test.ts)): the steps for each kind of project, read back from the rendered YAML.
- **Releases** ([`release.test.ts`](../../test/release.test.ts)): the version and notes from commits, and dry runs of the script in a temp repo.
- **Regressions** ([`regressions/`](../../regressions/README.md)): bugs this repo must never ship, such as overwriting a file or committing in a repo with history. CI breaks the code on purpose and expects the named test to fail. Add one when you change code that protects the user's files or git history. The runner itself is tested in [`check-safety.test.ts`](../../test/check-safety.test.ts).
- **This repo's own copies** ([`own-files.test.ts`](../../test/own-files.test.ts)): the hooks, skills, GitHub files and other files this repo shares with its templates are what `init` would write here. The rules are in [Checks](./04_checks.md#this-repos-own-copies).
- **End to end** ([`e2e.test.ts`](../../test/e2e.test.ts)): builds `dist/` once, then runs `dist/cli.js` in temp repos. A stale `dist/` can't hide a bug, but a failing build fails this file.
- **Installing** ([`install.test.ts`](../../test/install.test.ts)): installs a clean copy of the repo and the packed release with a temporary home, and checks that neither turns on hooks nor writes user config. It reuses pnpm's store and metadata cache, so it needs the network only for what they lack.
- **Setup eval checks** ([`setup-eval.test.ts`](../../test/setup-eval.test.ts)): a stand-in agent that does each thing wrong fails the matching check. The [eval](../../evals/setup/README.md) itself calls a paid model, so it never runs in `pnpm test` or CI.
- The full-screen pages are tested with `ink-testing-library`; don't test Ink's own rendering.

## Proving a fix

Every fix needs proof that it works: a test that fails before the fix and passes after it, a repro command, or before/after output. Say what the proof was when you hand back.

Proof isn't automatically a permanent test. Keep a new test only when both hold:

1. It catches a realistic regression that types, lint and existing tests miss.
2. Users would hit it, or it guards a high-stakes area: security, data loss, migrations, git safety.

Leave out tests for what types already guarantee, trivial logic, tests that mirror mock calls, and cosmetic tweaks. Extend an existing test or table before adding a new one. Zero new tests is a valid outcome.

## Async & timing

No sleeps or polling. Git and the CLI run with synchronous `spawnSync`/`execFileSync`, so each step has finished before the next assertion. A real agent is never started in tests: the lifecycle takes the agent as a callback, or a test puts a stand-in script named `claude` first on `PATH`.

## Fixtures & test data

**No test sees the developer's own config.** [`isolate.ts`](../../test/isolate.ts) runs before every test file and points git config and the user config at nothing real, for the test and every process it starts. A user config with `github: true` or `fill: claude` would otherwise make the end-to-end tests create GitHub repos and pay for agent runs. A test that needs a user config sets its own `XDG_CONFIG_HOME`.

None on disk, except the small projects in `evals/fixtures/`, which the setup eval and its test copy. [`helpers.ts`](../../test/helpers.ts) makes temp repos under the OS temp directory, and tests write the files they need into them. Never point a test at a real checkout.

## Related

- [Development setup](../operations/00_development.md)
