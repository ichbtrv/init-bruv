---
description: init commits after the agent exits, in one Finalize step that interactive and headless runs share.
issue: none
status: accepted
last_updated: 2026-12-24
---

# 0003. Commit after the agent

## Context

A headless run committed after its agent. An interactive agent kept the session and made the first commit itself, so nothing had to wait for the developer to quit it. That gave two ways to commit, and a fix to one could miss the other. What an agent commits also can't be checked by the CLI.

## Decision

- Both modes run Plan, Review, Apply, Agent, Finalize and Report through one path.
- The agent never commits. Finalize does, after the agent exits, so an interactive run waits until the developer quits it.
- The GitHub repo is created after the commit.

## Boundaries and invariants

- Finalize commits only in a repo without commits. In one with history, or if the agent committed anyway, it suggests a command instead.
- The commit names its files: the ones `init` wrote and the ones the agent created. A file that held the developer's uncommitted work before the session stays out, even if the agent changed it.
- An interrupted agent stops the run before the commit. A failed one doesn't.
- The report names every setup file that is left uncommitted.

## Alternatives

- **Let the interactive agent commit, as before:** nothing waits, but there are two paths, and the commit depends on an agent following its prompt.
- **End the session early and commit then:** the CLI can't end an agent's session without cutting off the developer.
- **Commit changed files of the developer's too:** they would often want that, but it could publish work they never chose to commit.

## Consequences

- A developer who keeps working in the session delays the commit, and what they change there lands in it.
- If they commit by hand in the session, `init` leaves the rest to them and doesn't create the GitHub repo.
- In a repo with history, the developer runs the suggested command, which an interactive agent used to do.
