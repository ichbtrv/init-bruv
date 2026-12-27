---
description: Skills from a folder or git repo are listed in the skills config, copied once, and owned by the project.
issue: none
status: accepted
last_updated: 2026-12-22
---

# 0001. Add skills from outside

## Context

`init` offers only the skills this CLI ships. Any other skill has to be copied and linked by hand in every project. Supporting outside skills changes the `skills` config format and lets `init` write files we didn't author, which an agent will then follow.

## Decision

An entry in `skills` is either the name of a shipped skill, as today, or a source:

```yaml
skills:
  - pr-description
  - name: release-notes
    path: ~/skills/release-notes
  - name: api-review
    git: https://github.com/owner/skills.git
    ref: v1.2.0             # optional: branch, tag or commit
    dir: skills/api-review  # optional: the skill's folder in the repo
```

- **Setup page:** "Agent skills" lists the shipped skills and those from config. "Add a skill" there takes a folder or git URL for this run.
- **Command:** `ichbtrv-init skills` lists what is available and what the project has. `skills add <name, folder or git URL>` (with `--ref` and `--dir`) and `skills remove <name>` change the project without prompts. The menu gets a Skills page that does the same.
- **Owned by the project:** an added skill is a plain copy in `.agents/skills/<name>/`, linked from `.claude/skills/`. The CLI never updates it. To get a newer version, remove it and add it again.
- **The folder is the list** of skills a project has. Config only says what `init` starts from, and adding a skill doesn't edit config.
- **A pin is optional.** The committed copy is what fixes the content. The plan shows the commit a git source resolved to.

## Boundaries and invariants

- Sources are fetched to a temporary folder before planning, so `plan` stays pure and the preview and `--dry-run` list every file with its source.
- Nothing from a source is ever run. A source without a `SKILL.md`, or with a symlink in it, is refused.
- An existing skill is skipped and reported, never overwritten or merged.
- `skills remove` refuses when the skill has uncommitted changes, so git can always bring it back.
- `doctor` notes a skill in the project config that is missing, and a link with no skill behind it.
- A later config layer replaces the whole `skills` list, as it does today.

## Alternatives

- **A separate `skillSources` key:** two lists to keep in step, and a name could be in one but not the other.
- **Managed copies the CLI updates:** needs a recorded source and version, and a way to detect local edits. Skills are meant to be adapted to the project.
- **Syncing like `.references/`:** those aren't committed, so teammates without the CLI wouldn't get the skills.
- **Requiring a commit pin:** safer against a changed source, but the reviewed, committed copy already gives that.

## Consequences

- Favourite skills go in the user config once and are ready in every new project.
- Existing configs stay valid.
- Fixes in a source don't reach projects that already copied it.
- A developer has to read an outside skill before committing it. The CLI shows the files, but can't judge them.
