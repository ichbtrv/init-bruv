---
description: The project's own vocabulary, one line per term.
---

# Glossary

Shared vocabulary for init-bruv, a personal CLI that prepares a repository for working with AI coding agents. One line per term. This is not a feature index.

## Terms

- **Target project** — the repository the CLI is run against, either brand-new or already existing. _Avoid:_ host repo, consumer.
- **AGENTS.md** — the single source of truth for agent rules in a target project; harness-specific files point back to it. _Avoid:_ treating CLAUDE.md as the source.
- **Harness** — an AI coding tool that works in a target project (Claude Code, Codex). _Avoid:_ agent runtime, IDE.
- **Harness adapter** — the harness-specific file that makes a harness read AGENTS.md (e.g. `CLAUDE.md`). _Avoid:_ integration, plugin.
- **Project description** — the human-owned account of what a target project is and why it exists, kept in `docs/PROJECT.md`. _Avoid:_ README, spec.
- **Git rules** — the commit-format and protected-branch constraints, enforced by local hooks and restated for agents in AGENTS.md. _Avoid:_ git policy, conventions.
- **Docs map** — the list of rules linking code paths in a target project to the docs that describe them. _Avoid:_ doc ownership, coverage file.
- **Operation** — one step of a plan, such as creating a file, committing or skipping a path, as data that the preview shows and one executor carries out. _Avoid:_ file op, task.
- **Ownership** — the one label every path or resource in a plan has: human, managed, generated or external. It decides whether the CLI may replace it. _Avoid:_ permission, status.
- **Human-owned** — written and maintained by the developer: created if missing, never overwritten. _Avoid:_ user file, unmanaged.
- **Managed file** — a file the CLI maintains and may replace on every run, such as the git hooks and checks. _Avoid:_ generated file, which is a separate label.
- **Generated file** — a file derived from other inputs and regenerated from them: `.references/README.md`, from the config. _Avoid:_ template, managed file.
- **External** — a copy that comes from another source and is synced from it, never edited: each reference in `.references/`. An outside skill is human-owned instead. _Avoid:_ vendored, third-party.
- **Check** — a managed script that `pre-commit` runs on staged changes and CI runs on every tracked file, through `.githooks/run-checks`. _Avoid:_ lint, doctor check.
- **Push checks** — the CI commands, and the checks that don't run at commit, run by `pre-push`. The protected branch check always runs and isn't one of them. _Avoid:_ pre-push checks, local CI.
- **CI off** — the CI answer is no and the target project has no `ci.yml` of its own. _Avoid:_ reading the answer alone, which is also no when the project has its own workflow.
- **Architecture rules** — the developer's list, in `docs/architecture-rules`, of what must not import what and which paths must not exist. _Avoid:_ lint rules, invariants.
- **Baseline** — the count of known breaks of each architecture rule per file, which may only shrink. _Avoid:_ allowlist, ignore file.
- **Eval** — a run by hand that lets a real agent set up throwaway repos and checks what it leaves behind. _Avoid:_ test, benchmark.
- **Regression** — a deliberate bug listed in `regressions/`, applied in memory to prove that a test catches it. _Avoid:_ safety bug, mutation, known bug.
- **Template** — a file the CLI writes into a target project, kept in one folder of this repo. _Avoid:_ scaffold, boilerplate.
- **Init commit** — the root commit of a repo that had no commits, on the main protected branch, holding the files `init` wrote and any the agent created during `--fill`. `init` makes it, after the agent exits. _Avoid:_ initial commit on a feature branch.
- **Setup commit** — the commit that `--commit` or the setup page asks for in a repo with history, holding the files `init` wrote and those the agent changed. With `--commit-branch` it goes on a new branch if the current one is protected. _Avoid:_ init commit, which is the root commit.
- **Finalize** — the step after the agent that works out what changed, commits it or suggests how, and creates the GitHub repo and its labels. _Avoid:_ hand-off, cleanup.
- **fill-docs skill** — the agent instructions `init` writes to `.agents/skills/fill-docs/` for replacing every `TODO(maintainer)` from the code; `--fill` starts an agent with it. _Avoid:_ doc generator.
- **Skill** — a procedure an agent follows for a recurring job, in `.agents/skills/<name>/` linked from `.claude/skills/`; it holds no rule that AGENTS.md or the docs don't. _Avoid:_ prompt, command.
- **Outside skill** — a skill the CLI doesn't ship, copied once from a folder or git repo and then owned by the project. _Avoid:_ plugin, reference.
- **Config** — YAML defaults for `init`, from the user file (`~/.config/init-bruv/config.yaml`) and the project file (`.init-bruv.yaml`), merged user then project then flags. _Avoid:_ settings, `.env`.
- **Reference** — another repo or folder synced read-only into `.references/<name>` for agents to read. _Avoid:_ dependency, subtree.
- **Doctor** — the read-only check that reports what a target project is missing or has out of date. _Avoid:_ lint, validate.
