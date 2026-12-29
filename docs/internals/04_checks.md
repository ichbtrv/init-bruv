---
description: The decisions behind the commit-time and CI checks for secrets, docs, architecture rules and regressions.
related:
  - docs/internals/01_architecture.md
---

# Checks

## How checks are built

- **Checks are scripts committed to the target project**, so they run in CI and for teammates without the CLI. `pre-commit` only calls `.githooks/run-checks`, which runs every check and shows all failures together. It is a separate file so that CI (`--all`) and a developer's own `pre-commit` can call the same thing.
- **Each Node check is a script of its own, built the same way**: a header that says why the check exists and how to run it, a pure exported validator that returns `{ file, line?, issue }` failures, and a small `main` that reads the repo and prints `ok` or `FAIL` with how to fix it. The style follows the check scripts in the [eve repo](https://github.com/vercel/eve/tree/main/scripts), formatted with `oxfmt` defaults. `run-checks` maps each name in `docsChecks` to its script. `check-lib.mjs` and `check-imports.mjs` hold what they share.
- **The Node checks use only Node itself and the scripts beside them**, because they run where the CLI and `node_modules` may not exist. `doctor` imports their parsing from the templates instead of keeping a second copy, so they must stay valid JavaScript before their placeholders are filled. Without Node, a commit skips them with a message, and `--all` and a push fail.

## Secrets

- **The secrets check looks only at added lines on commit**, so a secret that is already in history never blocks an unrelated change. `--all` scans every tracked file, and `doctor` reports that scan as notes, not failures, using the CLI's own copy of the script. A merge is skipped, because its lines are already committed elsewhere; CI covers it.
- **A fake key is excused by a marker on its own line** (`secrets-ok: <reason>`), not a commit trailer. A trailer would excuse the whole commit, and a later full scan couldn't see it. A format without comments, such as JSON, needs the marker inside the string, or the value built at runtime.
- **Only the committer's own `$HOME` counts as a personal path.** Matching any `/home/<name>/` would flag ordinary paths such as `/home/node/`. The path is skipped in CI and for a one-level home such as `/root`, so CI can't catch a leaked home path. A longer name that starts the same, such as `/Users/joanna` for `/Users/jo`, isn't reported. A character outside ASCII right after the path counts as part of a longer name, so a path before a curly quote is missed.
- **The secrets check never prints what it found**, only file, line and kind, because hook output ends up in agent transcripts and CI logs.

## Docs

- **Docs checks are opt-in, and chosen per project.** `docsChecks` is baked into the scripts like the protected branches, so teammates and CI need no config. Its order is flag → project config → current hooks → user config: unlike the protected branches, project config wins over the hooks so that editing it and re-running `init` takes effect, while one developer's own defaults never change a project's checks. `doctor` fails when the project config and the hooks disagree. The Node scripts are written once something needs them, and stay managed after it is turned off.
- **Each docs check finds something no other check does.** The nearest overlap is `links` with `doctor`: `doctor` also sees pages that aren't staged yet and runs when no docs check is on, but only `links` blocks a commit, runs in CI and covers `related`. Their names are a config format: removing one makes every run fail in a project whose config still lists it.
- **On commit, a docs check reports only what the commit adds**: it compares the index with `HEAD`, which also catches a deleted page that others link to. `--all` reports everything, so turning on `frontmatter` in an old project fails CI until its pages have descriptions; `init` never adds them, and `doctor` lists them as notes.
- **The links and orphans checks read inline and reference links.** A reference definition counts only when the page uses its label, because an unused one doesn't show up as a link.
- **The samples check stays silent when it can't be sure.** It reads export statements as text, with the scanner the architecture rules use, because the project's `typescript` may be missing, and its JavaScript API differs between versions. A CommonJS entry or a re-export from another package is not judged. A missing entry file is an error, since it means the package wasn't built.
- **The docs budget shares the `Docs-Skip` trailer with the docs map**, so there is one way to say "the docs are right as they are". It runs in `commit-msg`, where the commit type is known. In CI it needs a base to compare with: `CHECK_BASE`, or the pull request's base on GitHub. The commit `init` suggests carries the trailer when the budget is on, because a first setup always grows the docs.

- **The docs map skips a merge**, like the other commit-time checks: its changes were checked, or excused, when they were committed. So a mapped file edited while resolving a conflict isn't checked either. Telling that edit from git's own merge of both sides would mean redoing the merge. A squash merge is a normal commit, and is checked.

## Push checks

What runs before a push, and why, is in [ADR 0021](./adr/0021-run-checks-before-a-push.md). These choices came with building it:

- **A command runs with `sh -e`,** because a workflow step stops at the first error too. The same `a; b` would otherwise pass here and fail in CI.
- **`pre-push` works out what to compare each pushed commit with, and `run-checks --push` gets the pairs on stdin.** Only the hook knows the pushed refs, the remote and the protected branches.
- **An orphan counts as added when its page wasn't one before.** That includes an old page whose last link the push removes, as at commit.
- **Turning push checks off removes the commands from the hook.** A disabled list would look as if it still ran.

## Architecture rules

- **Architecture rules are a human-owned file, and only the checker is managed.** `init` can't know a project's layers, so it writes `docs/architecture-rules` once with examples. `architectureChecks` turns it on, with the same order of precedence as `docsChecks`. Each rule needs a reason, because that is what an agent reads when it breaks one.
- **A baseline that only shrinks lets an old project adopt a rule.** `docs/architecture-baseline` counts known breaks per rule and file. More than the count fails, and so does fewer, until the lower count is recorded. `--update-baseline` compares each rule's total with `HEAD` and refuses growth, unless the rule itself is new. Totals, not files, so moving a file doesn't count as a new break.
- **A commit checks only the staged files, unless a rule, the baseline, a `package.json` or a tsconfig is staged.** Those can break a rule in a file that isn't part of the commit.
- **Imports are found by a small scanner, not a parser**, for the same reason the samples check reads text. It skips comments, strings and templates, and follows relative paths, tsconfig `paths`, `#imports` and workspace packages, because an alias it couldn't follow would hide a break without saying so. `paths` and `baseUrl` are inherited through `extends` one by one, as TypeScript does. Only direct imports count, and type-only ones do too.

## Regressions

- **Regressions are applied in memory, where Node reads the file.** `check-safety-inject.mjs` is loaded with `--import` into Vitest and every Node process below it, and patches file reads. That one place covers code a test imports and files it reads itself, such as the hook templates, and it leaves the project's own Vitest config and setup files alone. It doesn't reach a built `dist/`, so an end-to-end test can't be the one that catches a bug. The first read leaves a marker, so a test that never loads the file is reported as that, not as a weak test.
- **Each regression runs in a process of its own with a time limit**, because a bug can make code loop forever. Test files run in parallel, but one file never runs beside itself, and a project that turned off `fileParallelism` gets one run at a time: tests that fail each other would look like a caught bug.
- **The regression run turns off Vitest's cache on disk.** Its key can't tell one bug from the next, so a run could get an earlier bug's code, and broken code would stay in `node_modules`.
- **Regression tests run only with `--all` and before a push**, because each bug is a test run. A bug only counts as caught when its test passes without it and fails with it. A file that no longer loads doesn't count.

## This repo's own copies

This repo uses what it ships, so many files exist both here and in `templates/`. [`own-files.test.ts`](../../test/own-files.test.ts) compares them with a plan made from this repo's own config, in `pnpm test` and so in CI.

- **The template is the source, and the copy is generated from it.** Edit the template, then [update the copy](../operations/00_development.md#git-hooks). This covers the hooks and checks, the skills and their Claude Code links, the GitHub files, `CLAUDE.md` and `regressions/README.md`. Values such as branch names are filled in the way `init` does it, so they don't count as a difference.
- **Files a project fills in are their own source here.** `AGENTS.md`, `README.md`, `.gitignore` and most of `docs/` start from a template and then differ. The test lists each with its reason, and fails when one no longer differs. Nothing compares their wording, so a convention changed in one still has to be carried to the other by hand.
- **A new template is compared by default.** It needs a matching copy or an entry in that list as soon as this repo's config turns it on. A hook, skill or GitHub file here that `init` wouldn't write fails too, so a removed template can't leave its copy behind.
- **Some templates have no copy here:** scripts for checks this repo leaves off, the starter user config, and the `.d.mts` files, which only type the scripts for this repo's own code and tests.

## Related

- [Architecture](./01_architecture.md)
- [Testing](./02_testing.md)
