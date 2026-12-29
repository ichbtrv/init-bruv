import { mkdirSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { apply } from "../src/application/setup/apply.ts";
import { plan } from "../src/domain/planning/plan.ts";
import { checkCommitHeader } from "../src/domain/rules/rules.ts";
import { readRepoState } from "../src/infrastructure/filesystem/repo-state.ts";
import { templates } from "../src/infrastructure/filesystem/templates.ts";
import { run, tempDir, tempRepo } from "./helpers.ts";

vi.setConfig({ testTimeout: 20_000 });

const answers = {
  name: "demo",
  description: "",
  protected: ["main", "master"],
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

function setup(withPackageJson = false) {
  const repo = tempRepo();
  if (withPackageJson) write(repo, "package.json", "{}\n");
  // These tests make the first commit themselves, the way a repo with history would.
  apply(
    repo,
    plan(readRepoState(repo), answers, { interactive: false, templates }).ops.filter(
      (op) => op.kind !== "git-commit",
    ),
    () => 0,
  );
  return repo;
}

function write(repo: string, path: string, content = "x\n") {
  mkdirSync(dirname(join(repo, path)), { recursive: true });
  writeFileSync(join(repo, path), content);
}

const git = (repo: string, ...args: string[]) => run(repo, "git", args);
const commit = (repo: string, ...messages: string[]) =>
  git(repo, "commit", "-q", ...messages.flatMap((m) => ["-m", m]));

function onBranch(withPackageJson = false) {
  const repo = setup(withPackageJson);
  git(repo, "add", "-A");
  expect(commit(repo, "chore: initialize agent docs and git rules").status).toBe(0);
  git(repo, "switch", "-q", "-c", "feat/x");
  return repo;
}

describe("commit-msg hook", () => {
  it("allows the first commit of an empty repo on main", () => {
    const repo = setup();
    git(repo, "add", "-A");
    expect(commit(repo, "chore: initialize agent docs and git rules")).toMatchObject({ status: 0 });
  });

  it("allows the suggested first commit on a new branch", () => {
    const repo = setup();
    expect(git(repo, "switch", "-q", "-c", "chore/init-bruv").status).toBe(0);
    git(repo, "add", "-A");
    expect(commit(repo, "chore: initialize agent docs and git rules").status).toBe(0);
  });

  it("blocks commits on a protected branch once it has history", () => {
    const repo = onBranch();
    git(repo, "switch", "-q", "main");
    write(repo, "a.txt");
    git(repo, "add", "a.txt");
    const r = commit(repo, "feat: add a");
    expect(r.status).not.toBe(0);
    expect(r.out).toContain("'main' is protected");
  });

  it("protects branch names that hold shell syntax without running them, and reads them back", () => {
    const repo = onBranch();
    const name = 'x$(touch${IFS}ran)`touch${IFS}ran`";touch${IFS}ran;"';
    const names = [name, "a\u00a0b"];
    const planFor = () =>
      plan(readRepoState(repo), { ...answers, protected: names }, { interactive: false, templates })
        .ops;
    apply(
      repo,
      planFor().filter(({ kind }) => kind === "update"),
    );

    git(repo, "add", "-A");
    expect(commit(repo, "chore: protect more branches")).toEqual({ status: 0, out: "" });
    const remote = tempDir();
    git(remote, "init", "-q", "--bare");
    git(repo, "remote", "add", "origin", remote);
    expect(git(repo, "push", "-q", "origin", `HEAD:refs/heads/${name}`).out).toContain(
      `pre-push: '${name}' is protected`,
    );
    git(repo, "switch", "-q", "-c", name);
    expect(git(repo, "commit", "--allow-empty", "-m", "feat: add nothing").out).toContain(
      `'${name}' is protected`,
    );
    expect(git(repo, "status", "--porcelain").out).toBe("");
    expect(readRepoState(repo).managedProtected).toEqual(names);
    expect(planFor().filter(({ kind }) => kind === "update")).toEqual([]);
  });

  it("rejects a message that isn't a conventional commit, with an example", () => {
    const repo = onBranch();
    write(repo, "a.txt");
    git(repo, "add", "a.txt");
    const r = commit(repo, "added a");
    expect(r.status).not.toBe(0);
    expect(r.out).toContain("not a conventional commit");
    expect(r.out).toContain("Example:  feat(auth):");
  });

  it("counts characters like checkCommitHeader, whatever the shell and locale", () => {
    const repo = onBranch();
    const shells = ["dash", "bash"].filter((shell) => run(repo, shell, ["-c", ":"]).status === 0);
    for (const length of [72, 73]) {
      const header = `feat: ${"xé語🚀".repeat(18)}${"ж".repeat(length - 72)}`;
      const ok = length === 72;
      expect(checkCommitHeader(header).ok).toBe(ok);
      write(repo, "msg", `${header}\n`);
      for (const shell of shells) {
        for (const LC_ALL of ["C", "en_US.UTF-8"]) {
          const r = run(repo, shell, [".githooks/commit-msg", "msg"], { LC_ALL });
          expect(r.status, `${shell} ${LC_ALL}: ${r.out}`).toBe(ok ? 0 : 1);
          if (!ok) expect(r.out).toContain("subject is 73 characters; keep it to 72 or fewer.");
        }
      }
    }
  });

  it("ignores comment lines in the message", () => {
    const repo = onBranch();
    write(repo, "a.txt");
    git(repo, "add", "a.txt");
    write(repo, "msg", "# Please enter the commit message\n\nfeat: add a\n# trailing comment\n");
    expect(git(repo, "commit", "-q", "--cleanup=strip", "-F", "msg").status).toBe(0);
  });

  it("blocks mapped code staged without its doc, naming both", () => {
    const repo = onBranch(true);
    write(repo, "package.json", '{"scripts":{}}\n');
    write(repo, "src/x.ts");
    git(repo, "add", "-A");
    const r = commit(repo, "build: add package.json");
    expect(r.status).not.toBe(0);
    expect(r.out).toContain("package.json -> docs/internals/03_scripts.md");
    expect(r.out).toContain("Docs-Skip:");
    expect(r.out).not.toContain("src/x.ts");
  });

  it("passes when the mapped doc is staged too", () => {
    const repo = onBranch(true);
    write(repo, "package.json", '{"scripts":{}}\n');
    write(repo, "docs/internals/03_scripts.md", "# Scripts\n\nNone yet.\n");
    git(repo, "add", "-A");
    expect(commit(repo, "build: add package.json").status).toBe(0);
  });

  it("passes with a Docs-Skip trailer", () => {
    const repo = onBranch(true);
    write(repo, "package.json", '{"scripts":{}}\n');
    git(repo, "add", "-A");
    expect(
      commit(repo, "build: add package.json", "Docs-Skip: empty manifest, no scripts yet").status,
    ).toBe(0);
  });

  it("does not accept an empty Docs-Skip reason", () => {
    const repo = onBranch(true);
    write(repo, "package.json", '{"scripts":{}}\n');
    git(repo, "add", "-A");
    expect(commit(repo, "build: add package.json", "Docs-Skip:").status).not.toBe(0);
  });

  it("matches globs across directories and never triggers on docs/", () => {
    const repo = onBranch();
    write(
      repo,
      "docs/docs-map",
      "src/server/* docs/internals/04_server.md\ndocs/* docs/internals/04_server.md\n",
    );
    git(repo, "add", "-A");
    expect(commit(repo, "docs: map the server", "Docs-Skip: map only").status).toBe(0);
    write(repo, "docs/internals/01_architecture.md", "# Changed\n");
    git(repo, "add", "-A");
    expect(commit(repo, "docs: rewrite architecture").status).toBe(0);
    write(repo, "src/server/deep/handler.ts");
    git(repo, "add", "-A");
    expect(commit(repo, "feat(server): add handler").out).toContain(
      "src/server/deep/handler.ts -> docs/internals/04_server.md",
    );
  });

  function mapped(doc: string) {
    const repo = onBranch();
    write(repo, "docs/docs-map", `src/* ${doc}\n`);
    write(repo, doc);
    write(repo, "src/plain.ts", "one\ntwo\nthree\n");
    git(repo, "add", "-A");
    git(repo, "commit", "-q", "--no-verify", "-m", "docs: map src");
    return repo;
  }

  it("matches mapped files and docs whatever their names", () => {
    const doc = "docs/internals/09_café.md";
    const repo = mapped(doc);
    const paths = [
      "src/[ab].ts",
      "src/a.ts",
      "src/back\\slash.ts",
      "src/café.ts",
      'src/quo"te.ts',
      "src/with space.ts",
    ];
    for (const path of paths) write(repo, path);
    git(repo, "add", "-A");
    const { out } = commit(repo, "feat: add files");
    expect(
      out
        .split("\n")
        .filter((line) => line.includes(" -> "))
        .sort(),
    ).toEqual(paths.map((path) => `  ${path} -> ${doc}`));
    write(repo, doc, "# Updated\n");
    git(repo, "add", "-A");
    expect(commit(repo, "feat: add files")).toEqual({ status: 0, out: "" });
  });

  it("counts a move out of a mapped path as a change, but a doc moved away as no update", () => {
    const repo = mapped("docs/internals/09_src.md");
    renameSync(join(repo, "src/plain.ts"), join(repo, "plain.ts"));
    git(repo, "add", "-A");
    expect(commit(repo, "refactor: move plain").out).toContain(
      "src/plain.ts -> docs/internals/09_src.md",
    );
    renameSync(join(repo, "docs/internals/09_src.md"), join(repo, "docs/internals/09_moved.md"));
    git(repo, "add", "-A");
    expect(commit(repo, "refactor: move plain").out).toContain(
      "src/plain.ts -> docs/internals/09_src.md",
    );
  });

  it("doesn't ask for the docs of changes a merge brings in", () => {
    const repo = mapped("docs/internals/09_src.md");
    git(repo, "switch", "-q", "-c", "feat/y");
    write(repo, "src/plain.ts", "changed\n");
    git(repo, "add", "-A");
    expect(commit(repo, "fix: change plain", "Docs-Skip: no behavior change").status).toBe(0);
    git(repo, "switch", "-q", "feat/x");
    write(repo, "b.txt");
    git(repo, "add", "-A");
    expect(commit(repo, "feat: add b").status).toBe(0);
    expect(git(repo, "merge", "-q", "--no-edit", "feat/y")).toEqual({ status: 0, out: "" });
  });
});

describe("secrets check", () => {
  // Built at runtime, so this file holds nothing that looks like a key.
  const aws = `AKIA${"A".repeat(16)}`;
  const env = { HOME: "/Users/jo.doe", CI: "" };
  const commitWith = (repo: string, extra: Record<string, string> = env) =>
    run(repo, "git", ["commit", "-q", "-m", "feat: add a"], extra);
  const scanAll = (repo: string, extra: Record<string, string> = env) =>
    run(repo, "sh", [".githooks/run-checks", "--all"], extra);

  it.each([
    ["private key", `-----BEGIN RSA ${"PRIVATE"} KEY-----`],
    ["AWS access key", aws],
    ["GitHub token", `ghp_${"a".repeat(36)}`],
    ["GitHub token", `github_pat_${"a".repeat(50)}`],
    ["npm token", `npm_${"a".repeat(36)}`],
    ["API key", `sk-ant-${"a".repeat(30)}`],
    ["Slack token", `xoxb-${"1".repeat(12)}`],
    ["your home folder path", "/Users/jo.doe/src/x"],
  ])("blocks a staged %s without printing it", (kind, value) => {
    const repo = onBranch();
    write(repo, "a.txt", `x\nkey = "${value}"\n`);
    git(repo, "add", "a.txt");
    const r = commitWith(repo);
    expect(r.status).not.toBe(0);
    expect(r.out).toContain(`a.txt:2: ${kind}\n`);
    expect(r.out).not.toContain(value);
  });

  it("passes other home folders, long kebab-case names and marked fakes", () => {
    const repo = onBranch();
    write(
      repo,
      "a.txt",
      `/home/node/app /Users/joxdoe/x\ntask-list-item-with-a-really-long-name\n${aws} # secrets-ok: test fixture\n`,
    );
    git(repo, "add", "a.txt");
    expect(commitWith(repo)).toEqual({ status: 0, out: "" });
    write(repo, "b.txt", `${aws} # secrets-ok:\n`);
    git(repo, "add", "b.txt");
    expect(commitWith(repo).out).toContain("b.txt:1: AWS access key");
  });

  it("checks only added lines at commit, and every tracked file with --all", () => {
    const repo = onBranch();
    write(repo, "old.txt", `${aws}\n${"line\n".repeat(20)}`);
    git(repo, "add", "old.txt");
    git(repo, "commit", "-q", "--no-verify", "-m", "feat: add old");
    git(repo, "mv", "old.txt", "moved.txt");
    write(repo, "moved.txt", `${aws}\n${"line\n".repeat(20)}more\n`);
    git(repo, "add", "-A");
    expect(commitWith(repo)).toEqual({ status: 0, out: "" });
    const r = scanAll(repo);
    expect(r.status).toBe(1);
    expect(r.out).toContain("moved.txt:1: AWS access key");
  });

  it("finds the right line in files with awkward names, whatever the user's diff config", () => {
    const repo = onBranch();
    for (const [key, value] of [
      ["diff.noprefix", "true"],
      ["diff.mnemonicPrefix", "true"],
      ["color.ui", "always"],
      ["grep.column", "true"],
    ])
      git(repo, "config", key!, value!);
    const names = ["with space.txt", "a:3:b.txt", 'quo"te.txt', "ünï.txt"];
    for (const name of names) write(repo, name, "one\ntwo\nthree\n");
    git(repo, "add", "-A");
    expect(commitWith(repo).status).toBe(0);
    for (const name of names) write(repo, name, `one\n++ b/decoy\ntwo\n${aws}\nthree\n`);
    git(repo, "add", "-A");
    const lines = commitWith(repo)
      .out.split("\n")
      .filter((l) => l.endsWith("AWS access key"));
    expect(lines.sort()).toEqual(
      ['"quo\\"te.txt":4', "a:3:b.txt:4", "with space.txt:4", "ünï.txt:4"].map(
        (l) => `${l}: AWS access key`,
      ),
    );
  });

  it("finds the home folder itself, but no longer name that starts the same", () => {
    const repo = onBranch();
    const leaks = [
      '{"cwd":"/Users/jo.doe"}',
      "cd /Users/jo.doe",
      "cd /Users/jo.doe\r",
      "PATH=/Users/jo.doe:/bin",
      "[/Users/jo.doe]",
      "It is in /Users/jo.doe.",
      "/Users/jo.doe2 /Users/jo.doe",
    ];
    const others = [
      "/Users/jo.doe2",
      "/Users/jo.doeman/x",
      "/Users/jo.doe-old",
      "/Users/jo.doe_old",
      "/Users/jo.doe.old",
      "/Users/jo.doeé",
      "/Users/joxdoe",
    ];
    write(repo, "a.txt", [...leaks, ...others, ""].join("\n"));
    git(repo, "add", "a.txt");
    for (const HOME of ["/Users/jo.doe", "/Users/jo.doe//"]) {
      const found = commitWith(repo, { HOME, CI: "" })
        .out.split("\n")
        .filter((line) => line.endsWith("your home folder path"));
      expect(found).toEqual(leaks.map((_, i) => `a.txt:${i + 1}: your home folder path`));
    }
  });

  it("skips the home folder check where the path is generic", () => {
    const repo = onBranch();
    write(repo, "a.txt", "/home/runner/work /root/.cache /root // /\n");
    git(repo, "add", "a.txt");
    expect(scanAll(repo, { HOME: "/home/runner", CI: "true" }).status).toBe(0);
    for (const HOME of ["/root/", "///", ""])
      expect(scanAll(repo, { HOME, CI: "" })).toEqual({ status: 0, out: "" });
  });

  it("doesn't block a conflicted merge over lines the other branch already has", () => {
    const repo = onBranch();
    write(repo, "a.txt", "ours\n");
    git(repo, "add", "-A");
    commitWith(repo);
    git(repo, "switch", "-q", "-c", "feat/y", "main");
    write(repo, "a.txt", `${aws}\n`);
    git(repo, "add", "-A");
    git(repo, "commit", "-q", "--no-verify", "-m", "feat: theirs");
    git(repo, "switch", "-q", "feat/x");
    expect(git(repo, "merge", "-q", "feat/y").status).not.toBe(0);
    git(repo, "checkout", "--theirs", "a.txt");
    git(repo, "add", "-A");
    expect(git(repo, "commit", "-q", "--no-edit").status).toBe(0);
  });
});

describe("pre-push hook", () => {
  function withRemote() {
    const repo = setup();
    const remote = tempDir();
    git(remote, "init", "-q", "--bare");
    git(repo, "remote", "add", "origin", remote);
    return repo;
  }

  it("allows creating main on the remote with only the init commit", () => {
    const repo = withRemote();
    git(repo, "add", "-A");
    commit(repo, "chore: initialize agent docs and git rules");
    expect(git(repo, "push", "-q", "origin", "main")).toMatchObject({ status: 0 });
  });

  it("rejects pushes to a protected branch that already exists on the remote", () => {
    const repo = withRemote();
    git(repo, "add", "-A");
    commit(repo, "chore: initialize agent docs and git rules");
    git(repo, "push", "-q", "origin", "main");
    git(repo, "switch", "-q", "-c", "feat/x");
    write(repo, "a.txt");
    git(repo, "add", "a.txt");
    commit(repo, "feat: add a");
    for (const source of [
      "feat/x",
      "HEAD@{0 days ago}",
      "HEAD^{/feat: add a}",
      "HEAD@{0\ndays ago}",
    ]) {
      const r = git(repo, "push", "-q", "origin", `${source}:refs/heads/main`);
      expect(r.status, source).not.toBe(0);
      expect(r.out).toContain("'main' is protected");
    }
  });

  it("rejects creating a protected branch with more than the init commit", () => {
    const repo = withRemote();
    git(repo, "switch", "-q", "-c", "feat/x");
    git(repo, "add", "-A");
    commit(repo, "chore: initialize agent docs and git rules");
    write(repo, "a.txt");
    git(repo, "add", "a.txt");
    commit(repo, "feat: add a");
    expect(git(repo, "push", "-q", "origin", "feat/x:master").out).toContain(
      "'master' is protected",
    );
  });

  it("rejects deleting a protected branch", () => {
    const repo = withRemote();
    git(repo, "add", "-A");
    commit(repo, "chore: initialize agent docs and git rules");
    git(repo, "push", "-q", "origin", "main");
    expect(git(repo, "push", "-q", "origin", ":main").out).toContain("'main' is protected");
  });

  it("allows pushes to other branches", () => {
    const repo = withRemote();
    git(repo, "switch", "-q", "-c", "feat/x");
    git(repo, "add", "-A");
    commit(repo, "chore: initialize agent docs and git rules");
    write(repo, "a.txt");
    git(repo, "add", "a.txt");
    commit(repo, "feat: add a");
    expect(git(repo, "push", "-q", "origin", "feat/x").status).toBe(0);
  });
});
