---
description: src/ is split into domain, infrastructure, application and UI folders, and the architecture rules enforce what each may import.
issue: none
status: accepted
last_updated: 2026-12-26
---

# 0023. Split src into layers

## Context

`src/` is one flat folder, and several files mix decisions with reading and writing. `refs.ts` plans a sync and runs git, `doctor.ts` reads the project and judges it, `config.ts` parses config and finds the files. Planning is pure by rule, but it imports the templates, which are read from disk when they load.

The layers exist only as separate import rules, so nothing says where new code goes. The command line should not need to know how references are synced, a GitHub repo is created or an agent is run.

## Decision

Every file in `src/` except `cli.tsx` is in one of four folders:

| Folder | Holds | Must not import |
| --- | --- | --- |
| `domain/` (`config`, `planning`, `references`, `rules`) | decisions, parsing and text | the other layers, the hook scripts, `ink`, `react`, or any Node module except `path`, `crypto` and `util` |
| `infrastructure/` (`filesystem`, `git`, `github`, `agents`) | reading and writing files, and running git, `gh` and agents | `application`, `ui`, `ink`, `react` |
| `application/` (`setup`, `references`, `skills`, `doctor`) | the order of steps in each command | `ui`, `ink`, `react`, `node:fs`, `node:child_process` |
| `ui/` | pages and unsaved edits | `infrastructure`, `node:fs`, `node:child_process` |

`cli.tsx` holds arguments, printing and the exit code. It must not import `infrastructure`, `node:fs` or `node:child_process`.

```mermaid
flowchart LR
  cli[cli.tsx] --> ui
  cli --> app[application]
  ui --> app
  app --> infra[infrastructure]
  app --> domain
  infra --> domain
  ui --> domain
  cli --> domain
```

- **The rules are in [`docs/architecture-rules`](../../architecture-rules),** with no baseline of known breaks. The planning code keeps its stricter rule: no Node module at all, except in the JSON plan, which hashes contents.
- **Services call infrastructure directly.** There are no interfaces to inject. Running an agent stays a parameter with a default, because tests need to replace it.
- **Behavior doesn't change.** Commands, flags, output, exit codes and written files stay the same.

## Boundaries and invariants

- **Planning gets the templates as input,** as it gets the repo state. `infrastructure` reads them, and `domain` knows only their paths.
- **`doctor` judges in `application`.** It shares its validators with the hook scripts, and those files also read and run things, so `domain` can't import them. Reading the project for it is in `infrastructure`.
- **A type belongs to the layer that decides with it.** The repo state and the changes of an agent session are `domain` types that `infrastructure` fills in.
- **Each kind of operation still needs an executor,** or the type check fails. The executors for files, git and `gh` are in their own folders, and `application` joins them.
- **The path check before a write stays in one place,** in `infrastructure/filesystem`.
- **No file stays at an old path to re-export a new one.**

## Alternatives

- **Keep the flat folder and add import rules per file:** no move, but every new file needs a rule, and forgetting one goes unnoticed.
- **Folders by feature, such as `references/` with its own planning and git code:** related code sits together, but the boundary that matters here, decisions apart from side effects, would need a naming rule inside each one.
- **Interfaces for git, files and `gh`, passed into the services:** services could be tested with fakes, but the tests already use real temp repos, which catch more.

## Consequences

- Where a file goes follows from what it does, and a wrong import blocks the commit.
- The import check reads direct imports only. A `domain` file that reaches the filesystem through an allowed import would pass, which is why it may import no other layer and no hook script.
- One change to a feature can touch three folders.
- Branches started before the move will conflict with it, and `git log` needs `--follow` to show a file's older history.
