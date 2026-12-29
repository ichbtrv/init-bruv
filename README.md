# init-bruv

A personal CLI that gets a repository ready for work with AI coding agents, and keeps it that way. Run it on a new project or one you already have: it never overwrites files you own, and it is safe to run again.

![The init-bruv menu, with options to set up the project, change config, sync references and run the doctor](./docs/images/menu.png)

## What you get

- **One place for the rules:** an `AGENTS.md` for every agent, with a `CLAUDE.md` that points to it.
- **A standard `docs/` tree:** an agent can fill it from your code, with you, using the `fill-docs` skill it installs.
- **Git hooks that enforce the rules:** no commits to `main`, conventional commit titles, no secrets, and docs that change along with the code they describe.
- **A CI workflow, if you want one:** it runs the commands found in your project, and the checks below.
- **GitHub files, if you want them:** issue and PR templates, PR title and size checks, and labels.
- **Agent skills, if you want them:** procedures for PR descriptions, simplifying a branch, taking a PR to merge, judging tests and writing docs, plus your own from a folder or git repo.
- **Versioned GitHub Releases, if you want them:** started by hand, with the version and notes taken from the commits.
- **Your tests before each push, if you want that:** the same commands as in CI, for a project with or without it.
- **Optional checks, at commit and in CI:**
  - **Docs:** pages are described, short enough for an agent to read, and free of broken links.
  - **Architecture:** your own rules for what must not import what.
  - **Regression tests:** proof that your tests catch the bugs that must never ship. These run only in CI or before a push.

## Setting up a project

Every answer is on one page, with what it leads to below. You review each file before anything is written.

![The setup page: project name, protected branches, checks and GitHub repo, with a preview of what will happen](./docs/images/setup.png)

## When a rule is broken

The commit stops, and the message says what is wrong, why the rule exists and how to fix it, so an agent can correct itself.

![A commit blocked because shared code imports from the UI, showing the file, the line and the reason for the rule](./docs/images/blocked.png)

## Getting started

```sh
pnpm install
pnpm build
pnpm add -g .
cd path/to/your/project
init-bruv                # menu: set up, config, doctor, references
init-bruv --yes          # set up without prompts
init-bruv --fill claude  # then let an agent fill the docs from the code
init-bruv config         # see and change every default
init-bruv doctor         # what is missing or out of date
init-bruv skills         # list, add and remove agent skills
init-bruv refs           # sync configured references into .references/
init-bruv init-user-config  # create your user config file
```

Installing changes no git hooks or config. To start from a user config with every key commented out, run `init-bruv init-user-config`: it creates `~/.config/init-bruv/config.yaml` if you have none. Change your defaults with `init-bruv config`, or edit that file or `.init-bruv.yaml` in the project; see [user docs](./docs/user/README.md).

In a repo with no commits, the first commit lands on `main` with the filled docs, and with `--github` it is pushed. An agent in your terminal doesn't commit: quit it when the docs are filled, and `init` makes the commit and reports what it did. Run `init-bruv --help` for every flag.

## Documentation

- [User guide](./docs/user/README.md): setup, config, checks and common questions
- [Who it's for and what it doesn't do](./docs/PROJECT.md)
- [Architecture](./docs/internals/01_architecture.md) and [glossary](./docs/internals/00_glossary.md)
- Rules for AI coding agents: [AGENTS.md](./AGENTS.md)

## License

[MIT](./LICENSE)
