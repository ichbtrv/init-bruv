# Setup eval

Checks that a real agent leaves a project set up as we expect. Each sample is a throwaway repo that goes through the CLI's own plan, writes and agent prompts. Then plain code grades what is there; no model judges anything.

```sh
pnpm eval:setup
pnpm eval:setup --case nobody-answers --samples 1
```

Run it after changing the `fill-docs` skill, a docs template or a prompt in [`agents.ts`](../../src/domain/planning/agents.ts). It calls a paid model, your Claude Code default, so it never runs in `pnpm test` or CI.

## Cases

| Case | What it sets up |
| --- | --- |
| `new-repo` | A project without commits. The agent gets the developer's answers, and setup makes the first commit on `main` after it |
| `existing-repo` | A project with history and its own `AGENTS.md`. The agent gets the developer's answers, and nothing is committed |
| `nobody-answers` | The same project, headless, as `--yes --fill claude` runs it. The agent commits nothing |

## What is checked

- `doctor`: every check passes, so the hooks are on and no link is broken.
- `commits`: only the commits the case expects, with valid titles. The agent never commits, so a repo with history gets no commit at all.
- `developer-files`: code is unchanged, and the developer's docs lost no text. The README may be reworded, because the skill asks for that. In a new repo, their code isn't committed for them.
- `facts`: the docs say what the code and the developer say.
- `unknowns`: a section nobody could fill still has its `TODO(maintainer)`.

The exit code is 1 when any sample fails. `BROKE` means that the agent didn't finish, for example at a usage limit, so nothing was graded.

**No check finds invented claims.** Read `docs.patch` in the run's folder under `evals/runs/`, which git ignores. The transcript, the `doctor` report and the git log are next to it.

## Limits

- A few samples show that the setup works, not that it always will. In a real project, run `init-bruv doctor` after the agent is done.
- The developer's answers come with the prompt, so the interview itself isn't tested.
- The agent gets no user settings, plugins or MCP servers. It may edit files in the repo and run `git`, `pnpm` and `node`, in Claude Code's sandbox. The real headless run may only edit files.

## Adding a case

Add an entry to [`cases.ts`](./cases.ts), and a small project in `evals/fixtures/<name>/` if it needs one. Pin pnpm in its `packageManager` and keep the lockfile, or agents reach for `npm`. Its test files can't end in `.test.js`, or this repo's own test run picks them up. A fact's pattern must not match the fixture before setup.
