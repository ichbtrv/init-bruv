---
description: Who init-bruv is for, what it does, and what it deliberately doesn't do.
---

# init-bruv

A personal, opinionated CLI (Node, TypeScript, Ink) that prepares a new or existing repository for work with AI coding agents: an `AGENTS.md`, a standard `docs/` tree, local git hooks that enforce the git rules, and a docs map checked at commit time.

## Who it's for

Its maintainer, starting or adopting a repo, and the coding agents that then work in it. Humans use the Ink setup page; agents and scripts run the same thing with flags and `--yes`.

## Principles

Safe on existing repos, harness-agnostic, usable by humans and agents, and it follows its own conventions. What each one rules out is in [AGENTS.md](../AGENTS.md#what-makes-init-bruv-special).

## Non-goals

Out of scope:

- Session briefings and a status line.
- Harness settings beyond pointer files, agent skill packs, planning workflows and issue trackers.
- Branch protection on the remote.
