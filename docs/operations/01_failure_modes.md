---
description: What to do when a setup, sync or doctor run goes wrong, and the traps to know before changing the CLI.
related:
  - docs/internals/01_architecture.md
---

# Failure modes and traps

Find the symptom, then the way out. Traps for people who change the CLI are [at the end](#traps-when-changing-the-cli).

## Setting up a project

### Nothing was written

- **"Init needs to change files that have staged changes":** no commit could keep your changes and `init`'s apart, so it stopped. Commit or unstage the files it names, then run it again.
- **"The setup can't be committed here":** the branch is protected, `HEAD` is detached, a merge or cherry-pick is in progress, or the new branch `chore/init-bruv` already exists or clashes with one of yours. Do what the message says, then run it again.
- **"The project changed after this plan was made":** something that decides the plan changed while you reviewed it, such as a first commit, a new file or `core.hooksPath`. Run `init` again and review the new plan.
- **An unknown flag:** always an error. When flags were ignored, `--yes --dryrun` wrote and committed files the developer only meant to preview.
- **git couldn't list the staged files:** `init` fails instead of assuming there are none. Run `git status` and fix what it reports.

### "Setup stopped early"

An operation failed, for example because a file appeared after the plan was made. Files written so far are kept. The agent, the commit and the GitHub repo are skipped.

Fix the cause and commit with the command in the report. A second run is safe, but it sees the files of the first one as yours, so apart from the hooks it leaves them out of its commit.

### "Init doesn't write through symlinks", or "... is a symlink"

`init`, `skills` and `refs` never write or delete through a symlinked folder, such as `docs/` or `.agents/`, even when it leads to another folder of the same project. Replace the link with a real folder, then run the command again. `init` checks its whole plan first, so it names every such link and writes nothing. Two links are fine: the project folder itself, and `.claude/skills/`, where `init` adds nothing if it is a link.

### The agent failed, was interrupted, or committed

| What happened | What `init` does | What to do |
| --- | --- | --- |
| It couldn't start, or exited with an error | commits anyway, because the files `init` wrote are complete; exits `1` | run the agent again, or fill the docs by hand |
| The files couldn't be recorded first | doesn't start the agent, and commits | fix the error it names |
| You pressed Ctrl-C | stops before the commit and the GitHub repo, and keeps every file | use the command in the report |
| The agent committed | makes no second commit and no GitHub repo | review its commits, which the report lists |

With `--commit` in a repo with history, only a session that ends well is committed. If the agent fails, is interrupted, commits or switches branches, `init` creates no branch, commits nothing, exits `1` and prints the command.

### What the agent changed is wrong or incomplete

`init` compares file contents from before and after the session. It doesn't know who made a change, so whatever you or another program does meanwhile is treated like the agent's work.

**Detected:**

- **A file created, edited or deleted** counts as the agent's, staged or not, and goes into the init commit or the suggested one.
- **A file that already held uncommitted work of yours** is left out and named in the report, and so is a copy of it under a new name.
- **A staged version that is no longer staged** is named, with the command that stages it again.
- **New commits on `HEAD` or any local branch**, also from another worktree, are listed. In a repo that had none, they stop the init commit and the GitHub repo.
- **Another branch or a detached `HEAD`:** files that differ between the two branches are listed as changed. The suggested commit holds only what differs from the current `HEAD`.

**Not detected:**

- Changes in nested repos and submodules, including which commit a submodule points to. If a nested repo loses its `.git`, its files still stay out of the commit.
- Changes to files git ignored before the session, even if they are tracked after it, and to files on disk that it ignores after it. A copy of an ignored file under a name git doesn't ignore looks like a new file, so check the list for one.
- Commits that no local branch and not `HEAD` reaches at the end, such as those on a detached `HEAD` that was left.
- Changes to files marked `assume-unchanged` or `skip-worktree`.
- Anything undone before the session ends, or changed after `init` compared the files. Don't edit while it commits.

### The commit or the GitHub repo failed

- **The commit failed:** git's reason is above the report. The files are kept and no GitHub repo is created. Fix the cause and use the suggested command. After `--commit`, the files are unstaged again, and a branch it created stays. Don't run `init --commit` a second time instead: it sees the files of the first run as yours and leaves them out.
- **`gh` failed:** the files and the init commit are in place. Fix what `gh` reports, then create the repo with `gh repo create`, or run `init-bruv --github` again. That run doesn't push. Nor does it create the issue templates' labels, because the templates exist by then: use the commands from the first report.
- **A label couldn't be created:** the files, the commit and the repo stay. Fix what `gh` reports, then run the commands in the report. If one says that its label exists, go on with the others.
- **The first push failed on a command:** with push checks on it runs them too, so the project's dependencies have to be installed. The GitHub repo and the commit stay. Install them, then `git push`.
- **`pre-push` blocks the first push of an older repo's protected branch:** the hook allows only a single root commit. A human can push once with `--no-verify`.

### A skill was left out

Its source couldn't be read, for example offline. The rest of the setup isn't affected. Run `init-bruv skills add <name>` later.

## Syncing references

- **`failed`:** the existing copy stays. If its source had changed, the message, `.references/README.md` and `doctor` all say that the old clone isn't current. Fix the source and sync again.
- **A reference is cloned again although the repo is the same:** the two URLs differ in something that could mean another repo, such as a port, the SSH user or the letter case of the path ([ADR 0015](../internals/adr/0015-compare-reference-sources.md)).
- **"`.references` is a symlink":** nothing was synced. Delete the link and sync again. A link to a single reference inside the folder is replaced by a real copy.

## Doctor

- **It misses something that was removed:** `doctor` reports a stale name only if git history has it, so a shallow clone finds less. Run `git fetch --unshallow`.
- **It reports a name that is meant:** drift in prose is a note and never fails the run. Leave it.
- **Git runs your own hooks, and they don't call ours:** `init` never turns off hooks a project already has, so it left `core.hooksPath` as it was. Add the lines `doctor` prints. They do nothing on a branch without `.githooks/`, because every branch shares `.git/hooks`.
- **Hooks are outdated or differ from the config:** run `init-bruv init`. It rewrites only the hooks and checks it wrote.

## Traps when changing the CLI

- **Bump `HOOKS_VERSION` in [`rules.ts`](../../src/domain/rules/rules.ts) whenever the rendered hooks change.** Without it `doctor` can't tell old hooks from new ones. [`own-files.test.ts`](../../test/own-files.test.ts) only notices that this repo's own copy is behind.
- **Resolve every project path with `safePath` in [`safe-files.ts`](../../src/infrastructure/filesystem/safe-files.ts) before you create, change or delete it.** A plain `join` follows a symlinked parent folder out of the project.
- **Replace a managed file with `replaceFile`, never by writing over it.** It writes a `.tmp-*` file beside the old one and renames it, so a failure keeps the old file. A process that is killed can leave the `.tmp-*` file, which is safe to delete. These can't work that way:
  - **`create`** must fail when the file already exists, and a rename would overwrite it. If the write is cut short, the new file can be incomplete. Delete it before you run `init` again, which would otherwise keep it.
  - **A reference folder** can't be renamed over a folder that has files, so sync moves the old copy to `<name>.old-*` first. If it is killed between the two renames, sync again and delete the `.old-*` folder.
  - **`link` and the git and GitHub operations** don't replace a file.
  - **Saving a config file** writes in place, because the file is the developer's and may be a link into their dotfiles, which a rename would replace.
- **Setting `core.hooksPath` makes git ignore the default hooks folder.** Never set it without checking that folder for active hooks.
- **`pre-push` reads its list of refs from stdin, which can be read only once.** The advice for calling our hook from the developer's saves that list and hands it back. The hook itself reads the whole list before it runs a command, and gives the command no input.
- **A pushed ref's name can hold spaces.** Git passes `HEAD@{1 day ago}` to `pre-push` as it was typed, so the hook takes each line's fields from the end. Read from the start, a push to a protected branch would get through.
- **Git sets `GIT_DIR` for a hook in a linked worktree.** A test that makes its own repo would then commit to this one, so `pre-push` unsets git's variables for the commands.
- **Branch names are checked by a pattern in [`branches.ts`](../../src/domain/rules/branches.ts), not by git,** so that reading config starts no process and the editor schema can use the same rule. It accepts what `git check-ref-format --branch` does, but never expands `@{-1}`. [`inputs.test.ts`](../../test/inputs.test.ts) compares it with git.
- **`commit-msg` can't tell an amend from a new commit.** Git passes it only the message file, and the environment of `--amend` is the same as that of `git commit -C HEAD`. `GIT_AUTHOR_DATE` also equals that of `HEAD` for two commits in one second, and the parent process's arguments can hold `--amend` inside a message. A guess would let a new commit pass on the doc of the one before it, so the docs map blocks and prints another way.
- **Escape free text before writing it into a hook.** Git allows `$(…)`, backticks and `"` in a branch name, and the shell would run them. [`rules.ts`](../../src/domain/rules/rules.ts) escapes the protected branches and the commands for a push, and undoes it when it reads them back.
- **Keep `sh` hooks POSIX,** with nothing beyond `git`, `grep` and `sed`: they run in any target project.
- **`sh` functions share their caller's variables,** because `local` isn't POSIX. A helper called inside a loop must not reuse the loop's names.
- **A template must not link to a file `init` doesn't create,** or `doctor` fails right after `init`. The end-to-end test catches this.
- **The starter `.gitignore` must never ignore a path `init` writes.** The init commit uses `git add -f`, but the command suggested in a repo with history doesn't, so it would fail there.

## Related

- [Development setup](./00_development.md): blocked commits and stale builds
- [Architecture](../internals/01_architecture.md)
- [User guide](../user/README.md)
