---
description: Which issue and PR files init-bruv can write to .github/, and where their labels come from with and without CI.
related:
  - docs/user/README.md
---

# GitHub files

Choose "GitHub files" on the setup page, or use `--github-files` or `githubFiles` in config, to write these to `.github/`:

| Name | What you get |
| --- | --- |
| `issue-templates` | forms for a bug, a feature and a PRD; blank issues are off |
| `pr-template` | a pull request description with problem, change and verification |
| `pr-title` | a check that the PR title follows the commit rules, because a squash merge makes it the commit |
| `pr-size` | a label on each PR for how many lines it changes |
| `stale-issues` | issues labelled `needs more info` close after 14 days without a reply |

The files are yours once written. If you already have issue or PR templates, those are left alone and no second set is added. `doctor` tells you when the `pr-title` check and the commit hook no longer agree.

The last three are GitHub Actions workflows, and the list on the setup page marks them. While CI is off, it opens with only the templates ticked. CI is off when you said no to it and the project has no `ci.yml` (see [CI](./README.md#ci)). A flag or config still writes every file it names.

## Labels

The labels come from a workflow that is added with these files, once it reaches a protected branch. With CI off, the issue templates alone don't add it:

- **If `init` creates the GitHub repo,** it creates their labels there with `gh`.
- **Otherwise,** the report prints the `gh label create` commands for you to run. They never change a label you already have.
