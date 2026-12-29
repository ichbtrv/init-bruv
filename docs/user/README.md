---
description: How to set up a project with init-bruv, configure it, and fix common problems.
---

# init-bruv

Prepare a new or existing repository for work with AI coding agents, and check later that it is still in shape.

## Getting started

1. Install it: `pnpm install && pnpm build && pnpm add -g .` in a clone of this repo.
2. In your project, run `init-bruv` and choose "Set up this project", or `init-bruv --yes` for defaults.
3. Fill the `TODO(maintainer)` items, by hand or with `--fill claude` (or `codex`).
4. Run `init-bruv doctor` any time to see what is missing or out of date.

`init-bruv --help` lists every flag.

## Setting up

"Set up this project" shows every answer at once, already filled in from your flags, config and project. The description comes from `package.json`, your GitHub repo or the README, whichever has one first. Change what you want, then choose "Review and set up" to see each file it will create, update or leave alone. Nothing is written until you confirm there, and `esc` takes you back to change an answer.

Each line of that plan, and of `--dry-run`, says who owns what it touches:

| Label | Meaning | What `init-bruv` may do |
| --- | --- | --- |
| `human` | yours to write and maintain, including the repo, its git config and its GitHub repo | create it if missing, never overwrite it |
| `managed` | maintained by `init-bruv`, such as the hooks | replace it |
| `generated` | derived from other inputs, such as `.references/README.md` | regenerate it |
| `external` | a copy from another source, such as a reference | sync it from that source, never edit it |

An agent that fills the docs is `human` too, because it edits your files with you or on your behalf.

Keep the description to one sentence: it goes into the docs and becomes the GitHub repo's description. When an agent fills the docs, tell it anything else it should know in "Agent context", or with `--context`:

```sh
init-bruv --fill claude --context "A rewrite of our old billing tool. Only the finance team uses it."
```

In a terminal, the agent opens so it can ask you questions. Quit it when the docs are filled: setup waits for that, then finishes.

- **In a repo without commits,** `init` makes the first commit, with its own files and the ones the agent created, and then the GitHub repo if you chose one.
- **In a repo with history,** it commits nothing, says so in the report, and prints the commands that make a branch and commit the files on it. If a hook rejects the commit, fix the cause and run only the commit command again. With `--commit`, it makes that commit itself, on the current branch. It stops before writing anything on a protected branch, and commits nothing if the agent fails. `--commit-message` sets the message.

Files you change yourself while the agent is open count as the agent's, so start other work after setup. A file that already held uncommitted work of yours stays out of the commit, and the report names it. If you interrupt the agent with Ctrl-C, `init` stops there, keeps every file and shows how to commit them.

`init` puts the context in the agent's prompt and in no file, but the agent may use it in the docs it writes. `--context` without an agent is an error.

### The plan as JSON

`init-bruv --json` prints the plan for an agent or a script to read, and writes nothing. See [The plan as JSON](./01_plan_json.md).

## Config

The easiest way to change config is the Config screen: choose it in the menu, or run `init-bruv config`. It shows every option at once, what each file sets and what `init` will use. Press `tab` to switch between your defaults and this project's, and `s` to save. Your comments in the files are kept.

Scripts and agents can use `init-bruv config` to print the options, and `config set <key> <value>` or `config unset <key>` to change one. Add `--project` to change the project file. References are edited on their own page or in the file.

The Settings page changes how the menu itself looks, such as numbering its items. That is the `menuNumbers` key in your user config.

Set defaults once in `~/.config/init-bruv/config.yaml`, or per project in `.init-bruv.yaml`. `init-bruv init-user-config` creates the user file with every key commented out, and never touches one that exists; the project file is yours to create. Installing writes neither. Flags override both; a key the config sets is what the setup page starts from, and what `--yes` uses. Files under the former name, `.ichbtrv-init.yaml` and `~/.config/ichbtrv-init/config.yaml`, still work when there is no file with the new name.

```yaml
protected: [main]
docsChecks: [frontmatter, size, links, orphans]
github: false
fill: claude
references:
  - name: toolkit
    path: ~/src/toolkit
    about: Shared helpers
  - name: ink
    git: https://github.com/vadimdemedes/ink.git
    ref: v6.0.0
```

Config is validated on every run; an unknown key or wrong type fails with the file, key and expected type. So does a reference name used twice in one file; a project's reference may still replace one of the same name in your user config. The editor schema is `schema/config.json`.

`protected` takes exact branch names that `git check-ref-format --branch` accepts, in config, on the setup page and with `--protected`. A pattern such as `release/*` is an error, because the hooks compare names exactly.

## Docs checks

These keep a project's docs easy for an agent to read. All are off until you choose them: tick them on the setup page or the Config screen, with `--docs-checks frontmatter,size`, or with `docsChecks` in config.

| Check | Fails when | Runs |
| --- | --- | --- |
| `frontmatter` | a page under `docs/` has no `description` in its frontmatter | commit, CI |
| `size` | a page is over `docsMaxBytes` (default 20000) | commit, CI |
| `links` | a relative link, or a `related` path, isn't in the repo | commit, CI |
| `orphans` | no other doc, `README.md` or `AGENTS.md` links to a page | CI, push |
| `samples` | a JavaScript or TypeScript sample imports something your package doesn't export; build the package first | CI, push |
| `budget` | a `fix`, `refactor`, `perf`, `test`, `build`, `ci` or `chore` commit adds more doc lines than it removes | commit, pull requests |

A commit is only blocked for problems it adds. CI reports every one, so give old pages a description before you turn on `frontmatter`; `doctor` lists them.

To change the checks later, edit `docsChecks` in `.init-bruv.yaml` and run `init-bruv init` again, which updates the scripts. `[]` turns them all off. Your user config only sets the checks for new projects. The checks need Node.

In CI, `budget` compares with the pull request's base branch, so set `fetch-depth: 0` on `actions/checkout`. Outside GitHub, set `CHECK_BASE` to the branch to compare with.

## Architecture rules

Rules written as prose drift. Turn on `architectureChecks`, on the setup page, with `--architecture-checks` or in config, and `init` writes `docs/architecture-rules` for you to fill in, one rule per line:

```text
no-import src/shared/* src/ui/* shared code must work without the UI
no-import src/*,!*.test.ts test/*,*.test.ts test helpers never ship
no-path src/legacy it was replaced by src/api; add new endpoints there
no-symlink src/* links break on Windows checkouts
```

- `no-import` covers JavaScript and TypeScript. It matches the file an import leads to, or a package name such as `react` or `node:*`. The path rules work in any project.
- `*` also matches `/`. Join globs with commas, and put `!` in front of one to leave it out.
- Files inside the part a rule keeps out may import each other.
- The reason is required. It is shown when the rule is broken.

**Adopting a rule that old code already breaks:** add the rule, then record the known breaks and stage the file it writes. From then on the numbers can only go down.

```sh
node .githooks/check-architecture.mjs --update-baseline
git add docs/architecture-rules docs/architecture-baseline
```

The rules run at commit and in CI, and need Node.

## Regression tests

A passing test suite doesn't prove that your safety checks are tested. Turn on `regressionTests`, on the setup page, with `--regression-tests` or in config, and list the bugs that must never ship in `regressions/`, such as "a guest can delete a project". CI applies each one in memory, runs the test that should notice, and fails if it still passes. Your files are never changed.

`init` writes `regressions/README.md`, which shows how to add one. To run them yourself:

```sh
node .githooks/check-safety.mjs
```

The setting used to be called `safetyTests`. A config file that still has it is rejected, with the new name: change the key to `regressionTests`.

The folder used to be called `safety-bugs/`. While that folder still holds bugs, the check and `init-bruv doctor` fail, because those bugs would not be checked. Move them, then remove the old README:

```sh
mkdir -p regressions && git mv safety-bugs/*.json regressions/
```

They need Vitest 3 or later, installed at the root of the project. CI has to install your dependencies before it runs `sh .githooks/run-checks --all`.

## CI

Turn on `ci`, on the setup page, with `--ci` or in config, and `init` writes `.github/workflows/ci.yml`. It installs your dependencies, runs your commands, and then runs the checks on the whole repo, for every pull request and every push to a protected branch. Some checks (`orphans`, `samples` and the regression tests) only run there, or [before a push](./03_push_checks.md).

`init` suggests the commands it finds: `check`, `lint`, `typecheck`, `build` and `test` in `package.json`, a `justfile` or a `Makefile`, and the usual ones for Rust, Go and Python with uv. Untick what you don't want, or add your own. Without the setup page, use `--ci-commands "pnpm run lint, pnpm run test"`, or `ciCommands` in config.

The file is yours once it is written. If you already have a `ci.yml`, it is left alone. To run the checks from it, add this step after your dependencies are installed:

```yaml
- run: sh .githooks/run-checks --all
```

`doctor` fails when a workflow runs a package script that no longer exists. See [Finding drift](#finding-drift).

**GitHub rejects the push because of the `workflow` scope:** your `gh` login may not change workflows. Allow it, then push again:

```sh
gh auth refresh -s workflow
```

## Finding drift

`init-bruv doctor` looks for instructions that no longer match the repo. It only reads files and git history: no AI, no network, and it never runs a command it finds.

| Where | What it finds | Result |
| --- | --- | --- |
| Workflows | `npm run x`, `pnpm run x` or `npm test` with no such script in the root `package.json` | fails |
| Docs | a relative link that leads nowhere | fails |
| Docs and skills | a path with a `/`, a package script, an `npx` package, or a `make` or `just` target that the project removed | note |
| Skills | an MCP server that was removed from `.mcp.json` | note |
| Skills | a command that isn't on your `PATH` | note |

- Docs are `AGENTS.md`, `README.md` and `docs/`, without changelogs and ADRs. Skills are each `SKILL.md` in `.agents/skills/` and `.claude/skills/`.
- Only code spans and shell blocks count, not plain text.
- "Removed" means that git history has it and the project doesn't. A name git never saw isn't reported, because it may be an example. A shallow clone has little history, so it finds less.
- A skill names a command when it is in `allowed-tools`, as in `Bash(gh:*)`, or starts a line in a shell block. One that the skill says how to install isn't reported.

Notes don't change the exit code. Fix the mention, or leave it if it is meant.

## GitHub files

Choose "GitHub files" on the setup page, or use `--github-files` or `githubFiles` in config, to add issue and PR templates, and workflows that check and label PRs. See [GitHub files](./02_github_files.md) for each one, and for where their labels come from.

## Agent skills

A skill is a procedure an agent follows for a recurring job. `init` always writes `fill-docs`. Choose "Agent skills" on the setup page, or use `--skills` or `skills` in config, to add more:

| Name | What it does |
| --- | --- |
| `pr-description` | writes a pull request description from the diff: problem, changes, verification |
| `pr-simplify` | takes a fresh look at a branch, and has to make its production code smaller |
| `pr-shepherd` | opens the PR, gets it reviewed, answers comments, fixes CI and merges |
| `test-audit` | decides whether a new test is worth keeping, and prunes weak ones |
| `technical-writing` | writes and reviews docs against the source |

Each one is written to `.agents/skills/<name>/`, and `.claude/skills/<name>` is a link to it, because Claude Code only looks there. On Windows, turn on Developer Mode and `git config core.symlinks true` so that links work. The files are yours once written, and one you already have is left alone. The rules stay in `AGENTS.md` and your docs; the skills only say how to follow them.

`pr-shepherd` pushes and merges, so an agent never starts it by itself. Type `/pr-shepherd` in Claude Code or `$pr-shepherd` in Codex.

### Adding your own

A skill can also come from a folder or a git repo, as long as that folder holds a `SKILL.md`. List your favourites in your user config, and the setup page starts with them ticked in every project:

```yaml
skills:
  - test-audit
  - name: release-notes
    path: ~/skills/release-notes
  - name: api-review
    git: https://github.com/owner/skills.git
    ref: v1.2.0             # optional: branch, tag or commit
    dir: skills/api-review  # optional: the skill's folder in the repo
```

A project config that sets `skills` replaces this whole list. For one project only, choose "Add a skill" in the "Agent skills" list on the setup page.

In a project that is already set up, use the Skills page in the menu, or the command:

```sh
init-bruv skills                      # what the project has and could add
init-bruv skills add test-audit
init-bruv skills add ~/skills/release-notes
init-bruv skills add https://github.com/owner/skills.git --dir skills/api-review
init-bruv skills remove test-audit
```

- **Read a skill before you commit it.** An agent will follow it, and it can include scripts. You see its source and files first, and `init-bruv` never runs them.
- **The copy is the project's own.** It isn't updated from its source. To get a newer version, remove it and add it again.
- **Removing needs a clean folder.** Everything in it has to be committed, so git can bring it back.
- **Private repos** work if git can already reach them, because `init-bruv` never asks for a login. If a skill's URL holds a password or token, it is used but never shown.

`doctor` tells you when a skill in the project config is missing, or a link has no skill behind it.

## Releases

Turn on `releases`, on the setup page, with `--releases` or in config, and `init` writes a workflow that makes versioned GitHub Releases. Once it is on your default branch, start it from the Actions tab, or with:

```sh
gh workflow run release.yml
```

It reads the commits since the last `vX.Y.Z` tag to choose the version, writes notes grouped by type, and creates the tag and the release. The first release is `v0.1.0`.

| Commits since the last release | Version |
| --- | --- |
| a breaking change: `!` after the type, or a `BREAKING CHANGE:` footer | major |
| a `feat` | minor |
| a `fix`, `perf` or `revert`, including git's own `Revert "…"` | patch |
| `Reapply "…"`, from reverting a revert | that of the commit it brings back |
| anything else | no release, unless you choose the bump |

To choose the version part yourself, add `-f bump=minor`. That is also how to stay below `v1.0.0` when a change is breaking. To see the version and notes without releasing:

```sh
node .github/scripts/release.mjs --dry-run
```

It doesn't publish to npm or change the version in `package.json`, and it doesn't wait for CI, so check that your default branch is green first.

## References

The References page, in the menu or from Config, lists every reference and whether it is synced. Add, edit or remove them there, and choose "Sync now" to copy them.

`init-bruv refs` syncs every configured reference into `.references/<name>` as real files: a remote git URL is shallow-cloned, a local git repo is cloned and later fetched, and a loose folder is copied. It prints `added`, `updated`, `unchanged` or `failed` per reference and exits `1` if any failed; a failed sync keeps the existing copy.

When you change a reference's URL or path to another repo, the next sync replaces its clone, along with any edits inside it. If the new source can't be cloned, the old clone stays and `failed` says which source it still holds. SSH and HTTPS URLs for the same repo count as the same source, so switching between them keeps the clone.

`--dry-run` lists what it would do, including each of its own files it would write or replace, with the same [labels](#setting-up) as a setup plan. `init-bruv doctor` reports references that are missing, cloned from a different source, not at their pinned ref, or no longer configured. For a different source it shows both URLs; run `init-bruv refs` to fix it. These reports, the generated `.references/README.md` and the config output leave out any password or token in a URL. Only the form shows it, while you edit that field.

`init-bruv` owns everything in `.references/` and may replace it, including a `README.md`, `.gitignore` or `.ignore` you put there yourself. Keep your own files, and any edits to a reference, somewhere else. `refs` changes nothing outside that folder.

## FAQ

**Will it overwrite my files?**
No. A file that exists is skipped and reported. That includes your `.gitignore`: `init` writes a starter one only when there is none. The git hooks and checks in `.githooks/` are the only files `init` rewrites, and only the ones it wrote: a hook of your own there is left alone, and `init` says how to run the checks from it. `.references/` is different: `init-bruv refs` [owns that folder](#references).

**What happens to git hooks I already have?**
They keep running. If `.git/hooks` holds hooks of your own, or `core.hooksPath` points to another folder, also in your global git config, `init` leaves that as it is and prints the lines that call its hooks from yours. Until you add them, commits and pushes aren't checked, and `doctor` fails and shows the lines again. `.git/hooks` isn't committed, so do this in each clone that has its own hooks. If an earlier version turned yours off, `doctor` says so. If your `pre-push` calls ours with the line an earlier version printed, replace it with the new lines, or yours gets no list of refs.

**What happens to changes I have staged?**
They stay staged, and the commit `init` makes or suggests names only other files. If an agent unstages something of yours, the report shows how to stage it again. If `init` has to change a file that has staged changes, it stops before writing anything and names the file. Commit or unstage it, then run `init` again.

**What does the secrets check block?**
Private keys, common API keys and tokens, and your own home folder path, in the lines a commit adds. It is a cheap first line of defense, not a full secret scanner. If a value is fake, say why on the same line: `secrets-ok: test fixture`. `doctor` lists possible secrets that are already committed.

**How do I run the same checks in CI?**
Let `init` write the workflow (see [CI](#ci)), or run `sh .githooks/run-checks --all` in your own. It checks every tracked file. It needs only git, and Node if the docs checks or architecture rules are on.

**How do I commit when the docs map or the docs budget blocks me, but the docs are right?**
Add a trailer to the commit message: `Docs-Skip: rename only, no behavior change`.
