---
description: CI, release and GitHub files are opt-in, written once, and then the project's own.
issue: none
status: accepted
last_updated: 2026-12-24
---

# 0016. Hand over the GitHub files

## Context

Workflows and templates differ in every project, and a wrong guess gives a CI that always fails. This decision was already in force. It was moved here from the architecture page.

## Decision

**CI**

- The workflow is opt-in and human-owned once written, so that file is the only record of which commands run. `init` doesn't write them to config, and `doctor` reads the workflow itself.
- A project with its own `ci.yml` keeps it, and `init` says how to run the checks from it.
- The project's commands run first and `run-checks --all` last, because the samples check needs a build and the safety tests need the dependencies.
- Python commands are suggested only for uv projects. Without a lockfile there is no telling how a project installs its test tools.

**Templates and labels**

- GitHub files are picked one by one, except the labels. Those come with whatever uses them, so a template can't name a label that doesn't exist.
- The labels workflow always creates all of them. It is human-owned, so a file added later couldn't extend it.
- A project with its own issue or PR templates keeps only those. GitHub accepts several places and spellings, and a second set would show up twice or hide the first.

**Releases**

- A release's version lives only in its tag. The workflow is started by hand and runs a script that reads the commits since the last tag. The `commit-msg` hook already enforces their format.
- The workflow and the script are human-owned too: a release process is the project's own to change, and nothing else depends on it.

## Boundaries and invariants

- Actions are pinned to a commit, with the version in a comment, because a tag can be moved to other code.
- The checkout doesn't keep its token, so later steps can't use it.
- The release script needs only Node, git and `gh`, which every GitHub runner has.

## Alternatives

- **Managed workflows the CLI updates:** they would overwrite the project's own changes.

## Consequences

- A newer template or action version doesn't reach a project that already has the file.
