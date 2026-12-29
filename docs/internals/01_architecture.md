---
description: The parts of the CLI, what each may read or write, what depends on what, and how data moves through a run.
related:
  - docs/internals/adr/README.md
  - docs/operations/01_failure_modes.md
---

# Architecture

`init-bruv` reads the target project, plans every change as data, shows the plan, then applies it. This page covers boundaries, dependencies and data flow. The reasons are in the [decision records](./adr/README.md), and what can go wrong is in [Failure modes and traps](../operations/01_failure_modes.md).

## Data flow

### Setting up a project

Interactive and headless runs take the same path ([ADR 0003](./adr/0003-commit-after-the-agent.md)):

```text
flags ─┐
config ┼─> answers ─> Plan ─> Review ─> Apply ─> Agent ─> Finalize ─> Report
repo ──┘
```

1. **Inputs.** Flags, repo state and config become the default answers. The setup page starts from them, and `--yes` uses them as they are. Each answer that isn't a plain default says where it came from. Outside skills are read into memory here.
2. **Plan.** A pure function turns repo state and answers into a list of operations, plus the staged files and symlinks in their way, and what rules out a requested commit. A run stops before Apply if there are any. Whether the run is interactive changes only how the agent is run.
3. **Review.** The setup page shows the whole plan, `git init` included, and nothing is written before the developer confirms it. A headless run prints the plan and follows its flags, so only it needs `--git-init`.
4. **Apply.** The plan is made again first, and if it differs from the reviewed one, nothing is written. Each operation runs in order, before the agent starts. The commit, the GitHub repo and its labels wait for Finalize.
5. **Agent.** If one is chosen, the CLI records the files, starts it and waits until it exits.
6. **Finalize.** Compares the files with that record, makes the init commit or the one `--commit` asks for ([ADR 0022](./adr/0022-commit-setup-on-request.md)), or prepares a suggested one, and creates the GitHub repo. With CI off, it then creates the labels of new issue templates there, or the report prints the commands ([ADR 0020](./adr/0020-create-labels-without-a-workflow.md)).
7. **Report.** Lists what was written, skipped, committed and left over, and what failed. After an agent, `doctor` runs too.

The CLI applies the plan after Ink exits, and prints it first, because the alternate screen leaves nothing in the scrollback.

### Other commands

- **`init --json`:** maps the plan of a headless run to a versioned format, separate from the internal operations, so a refactor can't change it. It never asks GitHub, and writes nothing ([ADR 0004](./adr/0004-print-the-plan-as-json.md)).
- **`refs`:** config and the clones on disk become a list of sync operations, which are printed (`--dry-run`) or applied to `.references/`.
- **`skills add`:** uses the same plan operations and executors as `init`, and commits nothing.
- **`config`:** reads both files, edits a draft and writes only the keys that changed.
- **`doctor`:** reads files, git history and the settings in the hooks, and returns checks and notes. It exits `1` if a check fails.

## Boundaries

`src/` has four layers, and [ADR 0023](./adr/0023-split-src-into-layers.md) says what each may import:

- **`domain/`:** decisions, parsing and text. It reads and runs nothing.
- **`infrastructure/`:** reading and writing files, and running git, `gh` and agents.
- **`application/`:** the order of steps in each command.
- **`ui/`:** pages and unsaved edits. `cli.tsx` sits beside the layers and starts everything.

| Part | Owns | Must not |
| --- | --- | --- |
| Command line ([`cli.tsx`](../../src/cli.tsx)) | arguments, printing, the exit code | hold the work itself, which is in the services |
| UI ([`ui/`](../../src/ui/App.tsx)) | pages and unsaved edits | use Node's file or process modules itself |
| Lifecycle ([`lifecycle.ts`](../../src/application/setup/lifecycle.ts)) | the order of a setup run | know how an agent, git or `gh` is run |
| Repo state ([`repo-state.ts`](../../src/infrastructure/filesystem/repo-state.ts)) | reading what planning knows about the target project | decide anything |
| Config ([`config/`](../../src/domain/config/config.ts), [`config.ts`](../../src/application/setup/config.ts)) | validating, merging and editing config; loading and saving it | write without a save ([ADR 0014](./adr/0014-layer-the-config.md)) |
| Branch names ([`branches.ts`](../../src/domain/rules/branches.ts)) | which protected branch names flags, config and the setup page accept, before planning | start git |
| Ownership ([`ownership.ts`](../../src/domain/rules/ownership.ts)) | who owns a path, and so whether a run may replace it | |
| Plan ([`plan.ts`](../../src/domain/planning/plan.ts)) | every decision to create, skip or update | read or write the target project |
| Plan as JSON ([`plan-json.ts`](../../src/domain/planning/plan-json.ts)) | the format other tools read | show file contents or a login |
| Apply ([`apply.ts`](../../src/application/setup/apply.ts), and an `executors.ts` in [`filesystem/`](../../src/infrastructure/filesystem/executors.ts), [`git/`](../../src/infrastructure/git/executors.ts) and [`github/`](../../src/infrastructure/github/executors.ts)) | carrying out each kind of operation | make decisions |
| Safe files ([`safe-files.ts`](../../src/infrastructure/filesystem/safe-files.ts)) | the rule for which paths in the project are safe to write, replace or delete, which the plan shares, and replacing a file in one step | follow a symlink inside the project |
| CI ([`ci.ts`](../../src/domain/planning/ci.ts)) | suggesting commands, rendering the workflow, finding scripts that are gone | read files itself; it gets their text |
| Agents ([`agents.ts`](../../src/domain/planning/agents.ts), [`agents/`](../../src/infrastructure/agents/agents.ts)) | how to start each agent and what its prompt says; running it, and how it ended | |
| Session ([`session.ts`](../../src/domain/planning/session.ts), [`git/session.ts`](../../src/infrastructure/git/session.ts)) | which changes made while the agent ran are the developer's; recording the files before and after | go by the index, `HEAD` or branch, which the agent can change |
| References ([`references.ts`](../../src/application/references/references.ts), [`git/references.ts`](../../src/infrastructure/git/references.ts)) | `.references/` | write outside it ([ADR 0002](./adr/0002-own-the-references-folder.md)) |
| Skills ([`skills.ts`](../../src/application/skills/skills.ts)) | adding, listing and removing skills | run anything from a source ([ADR 0001](./adr/0001-add-skills-from-outside.md)) |
| Doctor ([`doctor.ts`](../../src/application/doctor/doctor.ts), [`checks.ts`](../../src/application/doctor/checks.ts), [`notes.ts`](../../src/application/doctor/notes.ts), [`drift.ts`](../../src/application/doctor/drift.ts)) | read-only checks | change the project |

- **A new kind of operation needs an executor,** or `pnpm typecheck` fails. The `fill` executor only throws, because just the lifecycle can wait for an agent.
- **A skill's or reference's URL is shown without its login.** Labels, errors and forms leave it out. Only git and the form field being edited get the full URL.
- **The config and references pages share one set of unsaved edits,** so going from one to the other never saves or drops anything.
- **A project that already has a description is never asked for it again.** It comes from `package.json`, then the GitHub repo behind `origin`, then the README's opening paragraph. A failed or slow `gh` call is ignored.
- **The References section** goes only into a new `AGENTS.md`, and only when references are configured.

## Dependencies

[`docs/architecture-rules`](../architecture-rules) enforces what may import what, with a reason for each rule: the services work without the UI, planning is pure, and the UI doesn't touch files or processes directly.

- **`src/` and the hooks share code in one direction.** `doctor` imports its parsing and validators from [`templates/hooks/`](../../templates/hooks/check-lib.mjs), and the hooks import nothing from `src/`, because a target project has only them.
- **[`rules.ts`](../../src/domain/rules/rules.ts) connects the two.** It fills the settings, and the commands for a push, into the hooks and reads them back ([ADR 0013](./adr/0013-bake-settings-into-the-hooks.md)).
- **`templates/` holds every file that is written into a project.** The code decides whether a file is written and fills in its values.
- **Outside programs:** `git` always. `gh`, an agent and the network only for what needs them.

## Related

- [Decision records](./adr/README.md)
- [Failure modes and traps](../operations/01_failure_modes.md)
- [Checks](./04_checks.md): the decisions behind the commit-time and CI checks
- [Glossary](./00_glossary.md)
