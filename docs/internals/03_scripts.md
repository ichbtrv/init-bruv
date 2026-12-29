---
description: What each project script does and when to use it.
---

# Scripts

Package scripts from `package.json`. There is no Makefile or scripts folder.

## Common scripts

| Script | What it does | When to use it |
| --- | --- | --- |
| `pnpm build` | `tsc -p tsconfig.build.json` into `dist/` | Before running `node dist/cli.js` by hand |
| `pnpm typecheck` | `tsc --noEmit` | Before handing back work |
| `pnpm test` | `vitest run`; builds `dist/` for the end-to-end test | Before handing back work |
| `sh .githooks/run-checks --all` | Runs the commit-time checks on every tracked file, as CI does | After changing a check |
| `node .githooks/check-safety.mjs [--only <id>]` | Checks that the tests catch the bugs in `regressions/` | After changing one of those tests, or the code it protects |
| `pnpm eval:setup` | Lets a real agent set up throwaway repos and checks the result. Costs money | After changing the `fill-docs` skill, a docs template or an agent prompt; see its [README](../../evals/setup/README.md) |
| `node .github/scripts/release.mjs --dry-run` | Shows the next version and its notes | Before starting the release workflow |
| `pnpm setup:dev` | Turns on the repo's git hooks | Once, after cloning |
| `pnpm init-user-config` | Builds, then runs `init-bruv init-user-config`, which creates your user config if there is none | When you want a commented file to start from |
| `prepack` | Runs `pnpm build` | Automatically, before `pnpm pack` or a publish, so the package holds a fresh `dist/`; never on `pnpm install` |

## Dependencies

- `ink` and `react` — draw the full-screen pages.
- `meow` — parses the command line and rejects unknown flags.
- `yaml` — reads and edits the config files, keeping their comments, and reports the line of a syntax error. It also reads and writes workflow YAML.

## Gotchas

- `pnpm test` overwrites `dist/`. If you were trying a hand-edited build, rebuild after.
- To try the CLI by hand, run it in a `git init`'d temp folder, never in a real project.
