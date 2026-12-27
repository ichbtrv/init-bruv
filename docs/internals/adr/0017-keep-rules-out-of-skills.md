---
description: A skill is one copy of a procedure that names the rules to read, and never holds a rule itself.
issue: none
status: accepted
last_updated: 2026-12-24
---

# 0017. Keep rules out of skills

## Context

Skills repeat what an agent should do, next to an `AGENTS.md` that already holds the rules. This decision was already in force. It was moved here from the architecture page. Skills from outside are in [ADR 0001](./0001-add-skills-from-outside.md).

## Decision

- **Skills hold procedures, never rules.** A copied rule would drift from `AGENTS.md`, so a skill names the section to read.
- **Each skill has one copy, in `.agents/skills/`.** Claude Code only looks in `.claude/skills/`, so `init` adds a symlink there per skill, unless that whole folder is already a link.
- **`pr-shepherd` can't start by itself,** because it pushes and merges. `disable-model-invocation` stops Claude Code and `agents/openai.yaml` stops Codex.
- **A source that can't be read leaves that skill out with a note** instead of stopping `init`, because a favourite in the user config must not block work offline.

## Boundaries and invariants

- An outside skill is read into memory before planning, so `plan` stays pure and every file is on the review page.
- Symlinks in a source are refused: one could copy a private file into a commit.

## Alternatives

- **A copy per harness:** the copies would drift apart.

## Consequences

- Renaming a section of `AGENTS.md` can break a skill that names it. Search the skills first.
