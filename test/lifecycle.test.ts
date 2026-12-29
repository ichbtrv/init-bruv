import {
  chmodSync,
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { doctor } from "../src/application/doctor/doctor.ts";
import { readSetup, runSetup } from "../src/application/setup/lifecycle.ts";
import type { Answers } from "../src/domain/planning/plan.ts";
import { INIT_COMMIT_MESSAGE } from "../src/domain/rules/rules.ts";
import { runAgent } from "../src/infrastructure/agents/agents.ts";
import { readRepoState } from "../src/infrastructure/filesystem/repo-state.ts";
import { run, suggestedCommands, tempDir, tempRepo } from "./helpers.ts";

// Each case starts git dozens of times, which nears vitest's 5s default on a busy machine.
vi.setConfig({ testTimeout: 30_000 });
afterEach(() => void vi.unstubAllEnvs());

const NEW_DOC = "docs/internals/04_counting.md";
const ADD_DOC = `printf '# Counting\\n' > ${NEW_DOC}`;
const ANSWERS: Answers = {
  name: "demo",
  description: "",
  protected: ["main"],
  docsChecks: [],
  docsMaxBytes: 20_000,
  architectureChecks: false,
  regressionTests: false,
  pushChecks: false,
  ci: false,
  ciCommands: [],
  releases: false,
  githubFiles: [],
  skills: [],
  github: false,
  fill: undefined,
};
const MODES = [
  { mode: "headless", interactive: false },
  { mode: "interactive", interactive: true },
];

function standIn(name: string, script: string) {
  const bin = tempDir();
  writeFileSync(join(bin, name), `#!/bin/sh\n${script}\n`, { mode: 0o755 });
  vi.stubEnv("PATH", `${bin}:${process.env.PATH}`);
}

/** Records what the GitHub step was called with, and how many commits there were by then. */
function standInGh() {
  const log = join(tempDir(), "gh.log");
  standIn(
    "gh",
    `[ "$1 $2" = "repo create" ] && printf '%s | %s\\n' "$*" "$(git -C "$REPO" rev-list --all --count)" >> '${log}'`,
  );
  return () => (existsSync(log) ? readFileSync(log, "utf8") : "");
}

function project({ history = false, worktree = false } = {}) {
  let repo = tempRepo();
  vi.stubEnv("REPO", repo);
  const git = (...args: string[]) => run(repo, "git", args).out;
  const write = (path: string, text: string) => {
    mkdirSync(join(repo, path, ".."), { recursive: true });
    writeFileSync(join(repo, path), text);
  };
  const read = (path: string) => readFileSync(join(repo, path), "utf8");
  if (history) {
    write("src/a.js", "a\n");
    write("src/b.js", "b\n");
    git("add", ".");
    git("commit", "-qm", "chore: start");
  }
  if (worktree) {
    const linked = join(tempDir(), "linked");
    git("worktree", "add", "-q", "--detach", linked);
    repo = linked;
  }
  const setUp = async ({
    interactive = false,
    whileReviewing = () => {},
    ...answers
  }: Partial<Answers> & { interactive?: boolean; whileReviewing?: () => void } = {}) => {
    const lines: string[] = [];
    const print = (text: string) => void lines.push(text);
    const state = readRepoState(repo);
    whileReviewing();
    const { ok } = await runSetup({
      state,
      config: { references: [] },
      answers: { ...ANSWERS, ...answers },
      interactive,
      dryRun: false,
      runAgent,
      output: { log: print, error: print },
    });
    const out = lines.join("\n");
    const suggested = suggestedCommands(out);
    return {
      ok,
      out,
      report: out.slice(out.search(/^(Wrote|No files)/m)),
      suggested,
      runSuggested: () => run(repo, "sh", ["-ec", suggested.join("\n") || "exit 9"]),
    };
  };
  return {
    repo,
    git,
    write,
    read,
    setUp,
    commits: () => git("rev-list", "--all", "--count").trim(),
    committed: () =>
      git("show", "--name-only", "--format=", "-z", "HEAD").split("\0").filter(Boolean),
  };
}

it("names an invalid protected branch and where it was set, before planning", () => {
  const { repo, write } = project();
  const problem = (flags: { protected?: string }) => readSetup(repo, flags, { interactive: false });
  expect(problem({ protected: "main,a..b" })).toEqual({
    problem: expect.stringMatching(/^--protected: .*"a\.\.b"/),
  });
  write(".init-bruv.yaml", "protected: [main, release/*]\n");
  expect(problem({})).toEqual({
    problem: expect.stringMatching(/\.init-bruv\.yaml: protected\[1\]: .*"release\/\*"/),
  });
});

it("checks --commit-message against the commit rules, and takes it and --commit-branch only with --commit", () => {
  const { repo } = project();
  const read = (flags: { commit?: boolean; commitMessage?: string; commitBranch?: boolean }) =>
    readSetup(repo, flags, { interactive: false });
  expect(read({ commitBranch: true })).toEqual({
    problem: expect.stringContaining("Add --commit"),
  });
  expect(read({ commitMessage: "chore: x" })).toEqual({
    problem: expect.stringContaining("Add --commit"),
  });
  expect(read({ commit: true, commitMessage: "set up" })).toEqual({
    problem: expect.stringMatching(/^--commit-message: not a conventional commit title: "set up"/),
  });
  expect(read({ commit: true, commitMessage: `chore: ${"x".repeat(73)}` })).toEqual({
    problem: expect.stringContaining("over 72 characters"),
  });
  expect(read({ commit: true, commitMessage: "chore: x" })).toMatchObject({
    answers: { commit: { message: "chore: x" } },
  });
});

it("starts headless setup only in a git repo, and reads only the outside skills it will add", () => {
  const dir = tempDir();
  expect(readSetup(dir, {}, { interactive: false })).toEqual({
    problem: expect.stringContaining("Not a git repository"),
  });
  expect(readSetup(dir, { gitInit: true }, { interactive: false })).toHaveProperty("answers");
  expect(readSetup(dir, {}, { interactive: true })).toHaveProperty("answers");

  const { repo, write } = project();
  write(".init-bruv.yaml", "skills:\n  - name: mine\n    path: ./mine\n");
  write("mine/SKILL.md", "x\n");
  const outsideSkills = (skills: string | undefined, interactive: boolean) => {
    const setup = readSetup(repo, { skills }, { interactive });
    if ("problem" in setup) throw new Error(setup.problem);
    return setup.answers.outsideSkills?.map(({ name }) => name);
  };
  expect(outsideSkills(undefined, false)).toEqual(["mine"]);
  expect(outsideSkills("none", false)).toEqual([]);
  expect(outsideSkills("none", true)).toEqual(["mine"]);
});

describe("one lifecycle for both modes", () => {
  it.each([
    { repo: "new", history: false },
    { repo: "with history", history: true },
  ])(
    "changes the same files and makes the same commit without an agent (repo: $repo)",
    async ({ history }) => {
      const results = [];
      for (const { interactive } of MODES) {
        const { git, write, setUp } = project({ history });
        write("README.md", "# Mine\n");
        write("staged.txt", "staged\n");
        git("add", "staged.txt");
        write("loose.txt", "loose\n");
        const { ok, out } = await setUp({
          interactive,
          ci: true,
          ciCommands: ["npm test"],
          skills: ["test-audit"],
        });
        git("add", "-N", ".");
        results.push({
          ok,
          out,
          commit: git("log", "--all", "--format=%s %D %T"),
          files: git("diff"),
          index: git("ls-files", "-s"),
          config: git("config", "core.hooksPath"),
        });
      }
      expect(results[0]).toEqual(results[1]);
      expect(results[0]).toMatchObject({
        ok: true,
        commit: expect.stringContaining(history ? "chore: start" : INIT_COMMIT_MESSAGE),
        config: ".githooks\n",
      });
      expect(results[0]!.out).toContain("Skipped:\n  README.md (exists)");
    },
  );

  it.each(MODES)(
    "creates the GitHub repo after the commit, which waits for the agent ($mode)",
    async ({ interactive }) => {
      const { setUp, commits, committed, git } = project();
      const gh = standInGh();
      standIn(
        "claude",
        `${ADD_DOC}; [ "$(git rev-list --all --count)" = 0 ] && [ -z "$(git remote)" ] || exit 7`,
      );
      const { ok, report } = await setUp({ interactive, fill: "claude", github: true });
      expect(report).not.toContain("Failed:");
      expect(ok).toBe(true);
      expect(commits()).toBe("1");
      expect(committed()).toEqual(
        expect.arrayContaining([NEW_DOC, ".githooks/pre-push", ".claude/skills/fill-docs"]),
      );
      expect(git("status", "--porcelain")).toBe("");
      expect(gh()).toMatch(/--push \| 1\n$/);
    },
  );

  it.each([
    { mode: "headless", interactive: false, history: false },
    { mode: "interactive", interactive: true, history: false },
    { mode: "headless", interactive: false, history: true },
    { mode: "interactive", interactive: true, history: true },
  ])(
    "keeps the developer's staged changes staged and out of every commit ($mode, history: $history)",
    async ({ interactive, history }) => {
      const { git, write, setUp, commits, committed } = project();
      if (history) {
        for (const name of ["staged", "partly", "deleted", "unstaged"])
          write(`mine/${name}.txt`, "old\n");
        git("add", ".");
        git("commit", "-qm", "chore: start");
        git("rm", "-q", "mine/deleted.txt");
        write("mine/unstaged.txt", "edited\n");
      }
      write("mine/staged.txt", "staged\n");
      write("mine/partly.txt", "staged\n");
      git("add", "mine/staged.txt", "mine/partly.txt");
      write("mine/partly.txt", "staged, then edited\n");
      write("mine/untracked.txt", "new\n");
      const developersWork = () => [
        git("diff", "--cached", "--", "mine"),
        git("diff", "--", "mine"),
        git("status", "--porcelain", "--", "mine"),
      ];
      const before = developersWork();

      standIn("claude", ADD_DOC);
      const { ok, runSuggested, suggested } = await setUp({ interactive, fill: "claude" });
      expect(ok).toBe(true);
      expect(developersWork()).toEqual(before);
      expect(commits()).toBe("1");
      if (history) expect(runSuggested()).toMatchObject({ status: 0 });
      else expect(suggested).toEqual([]);

      expect(developersWork()).toEqual(before);
      expect(committed()).toEqual(
        expect.arrayContaining([NEW_DOC, "AGENTS.md", ".githooks/pre-push"]),
      );
      expect(committed().filter((path) => path.startsWith("mine/"))).toEqual([]);
      expect(git("status", "--porcelain")).toBe(before[2]);
    },
  );
});

describe("whatever the agent does", () => {
  it("commits only what init and the agent wrote, and says how to restage what the agent unstaged", async () => {
    const { git, write, read, setUp, committed } = project();
    write("partly.txt", "only staged\n");
    git("add", "partly.txt");
    const staged = git("ls-files", "-s");
    write("partly.txt", "edited\n");
    write("loose.txt", "loose\n");
    standIn("claude", `${ADD_DOC}; git add -A`);
    const { report } = await setUp({ fill: "claude", interactive: true });
    expect(committed()).toContain(NEW_DOC);
    expect(committed()).not.toEqual(
      expect.arrayContaining([expect.stringMatching(/partly|loose/)]),
    );
    const restage = report.split("\n").find((line) => line.includes("--cacheinfo"))!;
    run(process.env.REPO!, "sh", ["-c", restage]);
    expect(git("ls-files", "-s", "partly.txt")).toBe(staged);
    expect(read("partly.txt")).toBe("edited\n");
  });

  it("leaves out files that hold the developer's own uncommitted work, and names them", async () => {
    const { git, write, setUp, committed } = project();
    write(".gitignore", ".env\n");
    write(".env", "KEY=1\n");
    write("README.md", "# Mine\n");
    write("notes.txt", "private\n");
    write("a1.txt", "mine\n");
    standIn(
      "claude",
      "echo more >> README.md; mv notes.txt docs/notes.md; echo '# none' > .gitignore; echo x > 'docs/übersicht.md'; echo x > 'a[1].txt'; echo x > 'two words.md'; rm docs/user/README.md",
    );
    const { report } = await setUp({ fill: "claude" });
    expect(report).toContain(
      "Also left uncommitted, because they hold work of yours from before claude changed them:\n  .gitignore\n  README.md\n  docs/notes.md\n  notes.txt (deleted)\n",
    );
    expect(committed()).toEqual(
      expect.arrayContaining(["docs/übersicht.md", "a[1].txt", "two words.md", "AGENTS.md"]),
    );
    for (const path of [
      ".env",
      ".gitignore",
      "README.md",
      "docs/notes.md",
      "notes.txt",
      "a1.txt",
      "docs/user/README.md",
    ])
      expect(committed()).not.toContain(path);
    expect(git("status", "--porcelain", "a1.txt")).toBe("?? a1.txt\n");
  });

  it("leaves out nested repos and files git ignored, even when the agent makes git see them", async () => {
    const { repo, git, write, setUp, committed } = project();
    write(".gitignore", ".env\n");
    write("app/.env", "KEY=1\n");
    for (const nested of ["unwrapped", "added"]) {
      write(`${nested}/mine.txt`, `${nested}\n`);
      run(join(repo, nested), "sh", ["-c", "git init -q && git add . && git commit -qm mine"]);
    }
    standIn(
      "claude",
      "echo x > app/new.md; git add -f app/.env; git add added; rm -rf unwrapped/.git",
    );
    const { report } = await setUp({ fill: "claude" });
    expect(report).toContain("claude created or changed:\n  app/new.md\n\n");
    expect(committed()).toContain("app/new.md");
    for (const path of ["app/.env", "added", "unwrapped/mine.txt"])
      expect(committed()).not.toContain(path);
    expect(git("status", "--porcelain", "unwrapped")).toBe("?? unwrapped/\n");
  });

  it("sees the developer's edit from the same second as their commit, although the size is the same", async () => {
    const { repo, git, write, setUp } = project({ history: true });
    const atCommit = (path: string) => utimesSync(join(repo, path), 1e9, 1e9);
    git("config", "core.trustctime", "false");
    atCommit("src/a.js");
    git("add", "src/a.js");
    write("src/a.js", "b\n");
    for (const path of ["src/a.js", ".git/index"]) atCommit(path);
    standIn("claude", "echo more >> src/a.js");
    const { report, suggested } = await setUp({ fill: "claude" });
    expect(report).toContain("before claude changed them:\n  src/a.js\n");
    expect(suggested).not.toContain("src/a.js");
  });

  it("tells the developer's work from the agent's in a detached worktree while another process commits and writes", async () => {
    const { git, write, setUp, committed } = project({ history: true, worktree: true });
    write("staged.txt", "staged\n");
    git("add", "staged.txt");
    write("src/b.js", "c\n");
    standIn(
      "claude",
      `echo more >> src/a.js; (cd "$REPO" && git commit -q --allow-empty -m 'fix: elsewhere'); echo x > external.txt; echo more >> src/b.js`,
    );
    const { ok, report, runSuggested } = await setUp({ fill: "claude" });
    expect(ok).toBe(true);
    expect(report).toContain("claude created or changed:\n  external.txt\n  src/a.js\n");
    expect(report).toMatch(/none of them made by init-bruv:\n  \w+ fix: elsewhere\n/);
    expect(report).toContain("before claude changed them:\n  src/b.js\n");
    expect(runSuggested().status).toBe(0);
    expect(committed()).toEqual(expect.arrayContaining(["src/a.js", "external.txt"]));
    expect(git("status", "--porcelain")).toBe(" M src/b.js\nA  staged.txt\n");
  });

  it("makes no second commit and no GitHub repo when the agent committed, and names what is left", async () => {
    const { git, setUp, commits } = project();
    const gh = standInGh();
    standIn("claude", `${ADD_DOC}; git add docs; git commit -qm 'docs: fill'`);
    const { ok, report, runSuggested } = await setUp({
      fill: "claude",
      github: true,
      interactive: true,
    });
    expect(ok).toBe(false);
    expect(commits()).toBe("1");
    expect(report).toMatch(
      /New commits since claude started, none of them made by init-bruv:\n  \w+ docs: fill/,
    );
    expect(report).toContain("Nothing was committed, because the repo already has commits.");
    expect(report).toMatch(/Left uncommitted:\n  \.agents/);
    expect(report).not.toContain("The commit failed");
    expect(gh()).toBe("");
    expect(runSuggested().status).toBe(0);
    expect(git("branch", "--show-current")).toBe("chore/init-bruv\n");
    expect(git("status", "--porcelain")).toBe("");
  });

  it.each([
    ["switches an empty repo to another branch", "git switch -qc docs/fill-docs", true, undefined],
    ["exits with an error", "exit 3", false, "claude exited with status 3"],
  ])("still makes the first commit on main when the agent %s", async (_, script, ok, failure) => {
    const { git, setUp, commits, committed } = project();
    standIn("claude", `${ADD_DOC}; ${script}`);
    const result = await setUp({ fill: "claude" });
    expect(result.ok).toBe(ok);
    if (failure) expect(result.report).toContain(failure);
    expect(commits()).toBe("1");
    expect(git("branch", "--format=%(refname:short)")).toBe("main\n");
    expect(committed()).toContain(NEW_DOC);
    expect(git("status", "--porcelain")).toBe("");
  });

  it("commits what init wrote when the agent can't start", async () => {
    const { git, setUp, commits } = project();
    const { ok, report } = await runWithoutAgent(setUp);
    expect(ok).toBe(false);
    expect(report).toContain("claude couldn't start: spawnSync claude ENOENT");
    expect(commits()).toBe("1");
    expect(git("status", "--porcelain")).toBe("");
  });

  it.each(MODES)(
    "commits and publishes nothing when the agent is interrupted, and shows how to finish ($mode)",
    async ({ interactive }) => {
      const { git, setUp, commits } = project();
      const gh = standInGh();
      standIn("claude", `${ADD_DOC}; kill -INT $$`);
      const { ok, report, runSuggested } = await setUp({
        interactive,
        fill: "claude",
        github: true,
      });
      expect(ok).toBe(false);
      expect(commits()).toBe("0");
      expect(gh()).toBe("");
      expect(report).toContain("Nothing was committed, because claude was interrupted.");
      expect(report).toContain(`  ${NEW_DOC}\n`);
      expect(runSuggested().status).toBe(0);
      expect(git("status", "--porcelain")).toBe("");
    },
  );

  it("suggests one commit for its files and the agent's edits and deletions in a repo with history, without moving main", async () => {
    const { git, setUp, commits, committed } = project({ history: true });
    const main = git("rev-parse", "main");
    standIn("claude", `${ADD_DOC}; echo more >> src/a.js; git rm -q src/b.js`);
    const { ok, report, runSuggested } = await setUp({ fill: "claude", interactive: true });
    expect(ok).toBe(true);
    expect(commits()).toBe("1");
    expect(report).toContain("src/b.js (deleted)");
    expect(runSuggested().status).toBe(0);
    expect(committed()).toEqual(
      expect.arrayContaining(["src/a.js", "src/b.js", NEW_DOC, "AGENTS.md"]),
    );
    expect(git("status", "--porcelain")).toBe("");
    expect(git("rev-parse", "main")).toBe(main);
  });

  it("suggests committing on the agent's own branch when it made one", async () => {
    const { git, setUp } = project({ history: true });
    standIn("claude", `git switch -qc docs/fill-docs; ${ADD_DOC}`);
    const { suggested, runSuggested } = await setUp({ fill: "claude", interactive: true });
    expect(suggested).toEqual([expect.stringMatching(/^git add -- /)]);
    expect(runSuggested().status).toBe(0);
    expect(git("branch", "--show-current")).toBe("docs/fill-docs\n");
  });
});

describe("--commit in a repo with history", () => {
  const COMMIT = { message: "chore: it's set up" };
  function onBranch() {
    const found = project({ history: true });
    found.git("switch", "-qc", "feat/setup");
    return {
      ...found,
      start: found.git("rev-parse", "HEAD"),
      head: () => found.git("rev-parse", "HEAD"),
    };
  }

  it.each(MODES)(
    "makes one commit of its files and the agent's, and leaves the developer's work as it was ($mode)",
    async ({ interactive }) => {
      const { git, write, setUp, start, committed } = onBranch();
      write("mine/partly.txt", "staged\n");
      git("add", "mine/partly.txt");
      write("mine/partly.txt", "staged, then edited\n");
      write("mine/untracked.txt", "new\n");
      write("src/b.js", "edited\n");
      const developersWork = () => [
        git("diff", "--cached"),
        git("diff"),
        git("status", "--porcelain"),
      ];
      const before = developersWork();
      standIn("claude", `${ADD_DOC}; git rm -q src/a.js`);
      const { ok, report, suggested } = await setUp({
        interactive,
        fill: "claude",
        commit: COMMIT,
        docsChecks: ["budget"],
      });
      expect(report).not.toContain("Failed:");
      expect(ok).toBe(true);
      expect(git("rev-parse", "HEAD^")).toBe(start);
      expect(git("log", "-1", "--format=%s|%(trailers:only)").trim()).toBe(
        "chore: it's set up|Docs-Skip: first setup creates the project docs",
      );
      expect(committed()).toEqual(
        expect.arrayContaining([NEW_DOC, "AGENTS.md", ".githooks/pre-push", "src/a.js"]),
      );
      expect(committed().filter((path) => path.startsWith("mine/") || path === "src/b.js")).toEqual(
        [],
      );
      expect(developersWork()).toEqual(before);
      expect(report).toContain(`on feat/setup as ${git("rev-parse", "--short", "HEAD").trim()}.`);
      expect(report).not.toContain("didn't check this commit");
      expect(suggested).toEqual([]);
    },
  );

  it("puts the index back when a hook rejects the commit, and prints a command that commits the same on this branch", async () => {
    const { repo, git, write, setUp, start, head, committed } = onBranch();
    const hooks = tempDir();
    writeFileSync(join(hooks, "pre-commit"), "#!/bin/sh\nexit 1\n", { mode: 0o755 });
    git("config", "core.hooksPath", hooks);
    write("staged.txt", "staged\n");
    git("add", "staged.txt");
    const index = git("ls-files", "-s");
    const { ok, report, suggested, runSuggested } = await setUp({ commit: COMMIT });
    expect(ok).toBe(false);
    expect(report).toContain("Failed:\n  The commit failed.");
    expect(head()).toBe(start);
    expect(git("ls-files", "-s")).toBe(index);
    expect(existsSync(join(repo, "AGENTS.md"))).toBe(true);

    writeFileSync(join(hooks, "pre-commit"), "#!/bin/sh\n");
    expect(suggested).toHaveLength(1);
    expect(runSuggested().status).toBe(0);
    expect(git("log", "-1", "--format=%s %D").trim()).toBe("chore: it's set up HEAD -> feat/setup");
    expect(committed()).not.toContain("staged.txt");
  });

  it("says that its own hooks didn't check the commit when git runs others", async () => {
    const { git, setUp } = onBranch();
    git("config", "core.hooksPath", tempDir());
    const { ok, report } = await setUp({ commit: COMMIT });
    expect(ok).toBe(true);
    expect(report).toContain("The init-bruv hooks didn't check this commit");
  });

  it.each([
    ["fails", "exit 3", "claude failed"],
    ["is interrupted", "kill -INT $$", "claude was interrupted"],
    [
      "commits",
      "git commit -q --allow-empty -m 'docs: fill'",
      "the branch or its last commit changed in the meantime",
    ],
    [
      "switches branches",
      "git switch -q main",
      "the branch or its last commit changed in the meantime",
    ],
  ])("commits nothing when the agent %s, and shows how to finish", async (_, script, reason) => {
    const { git, setUp } = onBranch();
    standIn("claude", `${ADD_DOC}; ${script}`);
    const { ok, report, runSuggested } = await setUp({ fill: "claude", commit: COMMIT });
    expect(ok).toBe(false);
    expect(report).toContain(`Nothing was committed, because ${reason}.`);
    expect(git("log", "--all", "--format=%s")).not.toContain(COMMIT.message);
    expect(runSuggested().status).toBe(0);
    expect(git("status", "--porcelain")).toBe("");
    expect(git("branch", "--show-current")).not.toBe("main\n");
  });

  it.each([
    ["on a protected branch", "git switch -q main", "main is a protected branch"],
    ["on a detached HEAD", "git switch -q --detach", "HEAD is detached"],
    [
      "during a merge",
      "git commit -q --allow-empty -m 'fix: a'; git switch -qc other main; git commit -q --allow-empty -m 'fix: b'; git merge -q --no-commit --no-ff feat/setup",
      "A merge is in progress",
    ],
  ])("writes nothing %s", async (_, script, reason) => {
    const { repo, git, setUp, head } = onBranch();
    run(repo, "sh", ["-c", script]);
    const state = () => [head(), git("status", "--porcelain"), git("config", "--local", "--list")];
    const before = state();
    const { ok, out } = await setUp({ commit: COMMIT });
    expect(ok).toBe(false);
    expect(out).toContain(reason);
    expect(out).toContain("Nothing was written.");
    expect(state()).toEqual(before);
  });
});

describe("--commit-branch on a protected branch", () => {
  const COMMIT = { message: "chore: set up", newBranch: true };
  const BRANCH = "chore/init-bruv";
  function onMain() {
    const found = project({ history: true });
    return { ...found, start: found.git("rev-parse", "main") };
  }

  it.each(MODES)(
    "commits on a new branch from the commit the plan saw, and leaves the rest as it was ($mode)",
    async ({ interactive }) => {
      const { git, write, setUp, start, committed } = onMain();
      write("mine.txt", "staged\n");
      git("add", "mine.txt");
      write("src/b.js", "edited\n");
      const before = git("status", "--porcelain");
      standIn("claude", `[ "$(git branch --show-current)" = main ] || exit 7; ${ADD_DOC}`);
      const { ok, report, suggested } = await setUp({
        interactive,
        fill: "claude",
        commit: COMMIT,
      });
      expect(report).not.toContain("Failed:");
      expect(ok).toBe(true);
      expect(report).toContain(`on the new branch ${BRANCH} as `);
      expect(git("branch", "--show-current")).toBe(`${BRANCH}\n`);
      expect(git("rev-parse", "main", "HEAD^")).toBe(start + start);
      expect(committed()).toEqual(expect.arrayContaining([NEW_DOC, "AGENTS.md"]));
      expect(git("status", "--porcelain")).toBe(before);
      expect(suggested).toEqual([]);
    },
  );

  it("writes nothing when the branch already exists, also as a packed ref", async () => {
    const { git, setUp } = onMain();
    git("branch", BRANCH);
    git("pack-refs", "--all");
    const state = () => [
      git("symbolic-ref", "HEAD"),
      git("for-each-ref"),
      git("status", "--porcelain"),
      git("config", "--local", "--list"),
    ];
    const before = state();
    const { ok, out } = await setUp({ commit: COMMIT });
    expect(ok).toBe(false);
    expect(out).toContain(`${BRANCH} already exists`);
    expect(out).toContain("Nothing was written.");
    expect(state()).toEqual(before);
  });

  it.each([
    [
      "commits past the hooks",
      "git -c core.hooksPath=/dev/null commit -q --allow-empty -m 'docs: fill'",
    ],
    ["switches branches", "git switch -qc docs/fill"],
  ])("creates no branch when the agent %s, and shows how to finish", async (_, script) => {
    const { git, setUp } = onMain();
    standIn("claude", `${ADD_DOC}; ${script}`);
    const { ok, report, runSuggested } = await setUp({ fill: "claude", commit: COMMIT });
    expect(ok).toBe(false);
    expect(report).toContain("the branch or its last commit changed in the meantime");
    expect(git("branch", "--list", BRANCH)).toBe("");
    expect(git("log", "--all", "--format=%s")).not.toContain(COMMIT.message);
    expect(runSuggested().status).toBe(0);
    expect(git("status", "--porcelain")).toBe("");
    expect(git("branch", "--show-current")).not.toBe("main\n");
  });

  it("leaves a branch of that name alone when the agent made it", async () => {
    const { git, setUp, start } = onMain();
    standIn(
      "claude",
      `${ADD_DOC}; git branch ${BRANCH} "$(git commit-tree -p HEAD -m 'feat: mine' 'HEAD^{tree}')"`,
    );
    const { ok, report } = await setUp({ fill: "claude", commit: COMMIT });
    expect(ok).toBe(false);
    expect(report).toContain("Failed:\n  The commit failed.");
    expect(git("log", "-1", "--format=%s", BRANCH)).toBe("feat: mine\n");
    expect(git("branch", "--show-current")).toBe("main\n");
    expect(git("rev-parse", "main")).toBe(start);
  });

  it("stays on the new branch when a hook rejects the commit, and prints a command that only commits", async () => {
    const { git, setUp, start } = onMain();
    const hooks = tempDir();
    writeFileSync(join(hooks, "pre-commit"), "#!/bin/sh\nexit 1\n", { mode: 0o755 });
    git("config", "core.hooksPath", hooks);
    const { ok, report, suggested, runSuggested } = await setUp({ commit: COMMIT });
    expect(ok).toBe(false);
    expect(report).toContain(`You are now on the new branch ${BRANCH}.`);
    expect(git("branch", "--show-current")).toBe(`${BRANCH}\n`);
    expect(git("rev-parse", "HEAD", "main")).toBe(start + start);
    expect(git("diff", "--cached", "--name-only")).toBe("");

    writeFileSync(join(hooks, "pre-commit"), "#!/bin/sh\n");
    expect(suggested).toEqual([expect.stringMatching(/^git add -- /)]);
    expect(runSuggested().status).toBe(0);
    expect(git("log", "-1", "--format=%s %D").trim()).toBe(`${COMMIT.message} HEAD -> ${BRANCH}`);
  });
});

it.each([
  ["the first commit on another branch", "git commit -q --allow-empty -m 'chore: mine'"],
  ["hooks of the developer's own", "git config core.hooksPath mine"],
])(
  "writes nothing when %s appeared after the plan was made, and says to run it again",
  async (_, script) => {
    const { repo, git, setUp } = project();
    git("switch", "-qc", "trunk");
    const state = () => [
      git("symbolic-ref", "HEAD"),
      git("for-each-ref"),
      git("config", "--local", "--list"),
      git("status", "--porcelain"),
    ];
    let before: string[] = [];
    const { ok, out } = await setUp({
      whileReviewing: () => {
        run(repo, "sh", ["-c", script]);
        before = state();
      },
    });
    expect(ok).toBe(false);
    expect(out).toContain("Nothing was written. Run init-bruv again");
    expect(state()).toEqual(before);
  },
);

it("reports a failed commit with everything still there and the command to try again", async () => {
  const { repo, git, setUp, commits } = project();
  const gh = standInGh();
  const hooks = tempDir();
  const hook = join(hooks, "pre-commit");
  writeFileSync(hook, "#!/bin/sh\nexit 1\n");
  chmodSync(hook, 0o755);
  git("config", "core.hooksPath", hooks);
  const { ok, report, runSuggested } = await setUp({ github: true });
  expect(ok).toBe(false);
  expect(report).toContain("Failed:\n  The commit failed.");
  expect(gh()).toBe("");
  expect(existsSync(join(repo, "AGENTS.md"))).toBe(true);
  writeFileSync(hook, "#!/bin/sh\n");
  expect(runSuggested().status).toBe(0);
  expect(commits()).toBe("1");
});

describe("a step that fails partway", () => {
  it.each([
    ["file can't be written", "docs/internals"],
    ["git command fails", ".git/config.lock"],
  ])(
    "runs no agent, commit or GitHub step after a %s, and finishes on the next run",
    async (_, blocker) => {
      const { repo, git, write, read, setUp, commits } = project();
      const gh = standInGh();
      standIn("claude", "touch agent-ran");
      write(blocker, "mine\n");
      const { ok, report, runSuggested } = await setUp({ fill: "claude", github: true });
      expect(ok).toBe(false);
      expect(report).toContain("Nothing was committed, because setup stopped early.");
      expect(read(blocker)).toBe("mine\n");
      expect(existsSync(join(repo, "agent-ran"))).toBe(false);
      expect(gh()).toBe("");
      expect(commits()).toBe("0");

      rmSync(join(repo, blocker));
      expect(runSuggested().status).toBe(0);
      expect(git("status", "--porcelain")).toBe("");
      expect(await setUp()).toMatchObject({ ok: true });
      expect(doctor(repo).checks.filter((check) => !check.ok)).toEqual([]);
    },
  );

  it.each([
    ["the index", "touch .git/index.lock"],
    ["HEAD", "git switch -qc docs/fill-docs; touch .git/HEAD.lock"],
  ])("still reports and suggests the commit when the agent left %s locked", async (_, script) => {
    const { repo, git, setUp, commits } = project();
    standIn("claude", `${ADD_DOC}; ${script}`);
    const { ok, report, runSuggested } = await setUp({ fill: "claude" });
    expect(ok).toBe(false);
    expect(report).toContain("Failed:\n  The commit failed.");
    expect(report).toContain(`  ${NEW_DOC}\n`);
    expect(commits()).toBe("0");
    for (const lock of ["index.lock", "HEAD.lock"])
      rmSync(join(repo, ".git", lock), { force: true });
    expect(runSuggested().status).toBe(0);
    expect(git("status", "--porcelain")).toBe("");
  });

  it("says that the GitHub repo exists when only the push to it failed", async () => {
    const { setUp } = project();
    standIn("gh", 'git -C "$REPO" remote add origin https://github.com/me/demo.git; exit 1');
    const { ok, report } = await setUp({ github: true });
    expect(ok).toBe(false);
    expect(report).toContain("Created the private GitHub repo demo. Push");
  });
});

describe("the labels the issue templates use, with CI off", () => {
  const ORIGIN = "https://github.com/me/demo.git";
  const WITH_TEMPLATES: Partial<Answers> = {
    github: true,
    githubFiles: ["issue-templates", "pr-template"],
  };
  /** Records every gh call, one bracketed argument after the other. */
  function recordGh(onLabel = "") {
    const log = join(tempDir(), "gh.log");
    writeFileSync(log, "");
    standIn(
      "gh",
      `printf '[%s]' "$@" >> '${log}'; echo >> '${log}'
      case "$1 $2" in "repo create") git -C "$REPO" remote add origin ${ORIGIN} ;; "label create") ${onLabel || ":"} ;; esac`,
    );
    return () =>
      readFileSync(log, "utf8")
        .split("\n")
        .filter((line) => line.startsWith("[label]"));
  }
  const labelCommands = (report: string) =>
    report.split("\n").filter((line) => line.startsWith("  gh label create "));

  it("creates them in the GitHub repo it just created, and in no other remote", async () => {
    const { git, setUp } = project();
    git("remote", "add", "upstream", "https://github.com/them/demo.git");
    const labels = recordGh();
    const { ok, report } = await setUp(WITH_TEMPLATES);
    expect(ok).toBe(true);
    expect(labels()).toEqual([
      expect.stringContaining("[bug]"),
      expect.stringContaining("[enhancement]"),
      `[label][create][prd][--color][5319e7][--description][A problem, solution and scope before code][--repo][${ORIGIN}][--force]`,
    ]);
    expect(report).toContain("Created the labels bug, enhancement, prd in it.");
    expect(labelCommands(report)).toEqual([]);
  });

  it.each([
    { when: "no GitHub repo was asked for", answers: { github: false }, ok: true },
    {
      when: "origin appeared while the agent ran",
      answers: { fill: "claude" as const },
      ok: false,
    },
  ])("only prints commands that can't change a label when $when", async ({ answers, ok }) => {
    const { repo, setUp } = project();
    const labels = recordGh();
    standIn("claude", `git remote add origin ${ORIGIN}`);
    const result = await setUp({ ...WITH_TEMPLATES, ...answers });
    expect(result.ok).toBe(ok);
    expect(labels()).toEqual([]);
    expect(run(repo, "sh", ["-c", labelCommands(result.report).join("\n")]).status).toBe(0);
    expect(labels()).toEqual([
      "[label][create][bug][--color][d73a4a][--description][Something is broken]",
      "[label][create][enhancement][--color][a2eeef][--description][A new behavior or improvement]",
      "[label][create][prd][--color][5319e7][--description][A problem, solution and scope before code]",
    ]);
  });

  it("keeps the files, the commit and the repo when one can't be created, names it and prints the commands", async () => {
    const { git, setUp, commits } = project();
    recordGh('[ "$3" != enhancement ]');
    const { ok, report } = await setUp(WITH_TEMPLATES);
    expect(ok).toBe(false);
    expect(report).toContain("Created the private GitHub repo demo and pushed main.");
    expect(report).toMatch(/Creating the GitHub labels failed: .*gh label create enhancement/);
    expect(labelCommands(report)).toHaveLength(3);
    expect(commits()).toBe("1");
    expect(git("status", "--porcelain")).toBe("");
  });
});

it("treats a repo as one with history while HEAD names a branch without commits", async () => {
  const { git, setUp, commits } = project({ history: true });
  git("switch", "-q", "--orphan", "empty");
  await setUp();
  expect(commits()).toBe("1");
  expect(git("branch", "--show-current")).toBe("empty\n");
});

/** Keeps git, node and the shell on PATH, but none of the developer's own agents. */
async function runWithoutAgent(setUp: ReturnType<typeof project>["setUp"]) {
  vi.stubEnv("PATH", "/usr/bin:/bin");
  return setUp({ fill: "claude" });
}
