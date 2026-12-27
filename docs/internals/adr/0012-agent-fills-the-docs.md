---
description: An agent fills the generated docs in a session init starts, and init works out what it changed by comparing files.
issue: none
status: accepted
last_updated: 2026-12-24
---

# 0012. Let an agent fill the docs before the first commit

## Context

`init` writes docs with `TODO(maintainer)` items that only the code and the developer can answer. Filling them after the first commit forced a branch and a pull request before any real work could start. This decision was already in force. It was moved here from the architecture page.

## Decision

- **Filling the docs is the agent's job, guided by the `fill-docs` skill.** The skill is plain markdown, so any harness can follow it. In a new repo it happens before the init commit.
- **What the agent changed is found by comparing file contents before and after,** hashed through a temporary copy of the index. The real index, `HEAD` and branch play no part, so an agent that stages, commits or switches can't mislead it.
- **Agent context goes only into the prompt.** `--context` belongs to one run, so it has no config key and `init` writes it to no file. Without an agent it is an error, because dropping it silently would lose what the developer wrote.
- **`doctor` runs after the agent,** in both modes.

## Boundaries and invariants

- The parent waits in `spawnSync`, because one that keeps reading the terminal would take keystrokes from the agent. It catches Ctrl-C, so it can still report.
- A failed or missing agent doesn't stop the commit, because the files `init` wrote are complete. An interrupted one does, because the developer asked to stop.
- A file that held the developer's uncommitted work stays out of the commit and is named in the report. So does a copy of its content under a new name.
- The agent never commits ([ADR 0003](./0003-commit-after-the-agent.md)). Its prompt and the skill both say so.

## Alternatives

- **Put the context in the project description:** the description is published, in the docs and as the GitHub repo's description, so instructions for the agent don't belong in it.
- **Ask git what the agent changed:** an agent that commits or switches branches would hide its changes.

## Consequences

- The comparison has [limits](../../operations/01_failure_modes.md#what-the-agent-changed-is-wrong-or-incomplete): it can't tell the agent's edits from anyone else's during the session.
