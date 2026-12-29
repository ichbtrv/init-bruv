import { existsSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { apply } from "../src/application/setup/apply.ts";
import { type Answers, plan } from "../src/domain/planning/plan.ts";
import { formatPlan } from "../src/domain/planning/summary.ts";
import { DOCS_CHECKS } from "../src/domain/rules/rules.ts";
import { readRepoState } from "../src/infrastructure/filesystem/repo-state.ts";
import { templates } from "../src/infrastructure/filesystem/templates.ts";
import { followChainingHelp, run, tempDir, tempRepo } from "./helpers.ts";

// Each push runs hooks, and some of them start Node.
vi.setConfig({ testTimeout: 20_000 });

const answers: Answers = {
  name: "demo",
  description: "",
  protected: ["main"],
  docsChecks: [],
  docsMaxBytes: 20_000,
  architectureChecks: false,
  regressionTests: false,
  pushChecks: true,
  ci: false,
  ciCommands: [],
  releases: false,
  githubFiles: [],
  skills: [],
  github: false,
  fill: undefined,
};

const git = (repo: string, ...args: string[]) => run(repo, "git", args);
const push = (repo: string, ...refs: string[]) => git(repo, "push", "-q", "origin", ...refs);
const page = (body = "") => `---\ndescription: A page.\n---\n\n${body}\n`;

function commit(repo: string, files: Record<string, string>) {
  for (const [path, content] of Object.entries(files)) {
    mkdirSync(dirname(join(repo, path)), { recursive: true });
    writeFileSync(join(repo, path), content);
  }
  git(repo, "add", "-A");
  expect(git(repo, "commit", "-q", "--no-verify", "--allow-empty", "-m", "feat: change").out).toBe(
    "",
  );
}

/** A repo on `feat/x`, whose `main` is already on the remote with `files`. */
function setup(chosen: Partial<Answers>, files: Record<string, string> = {}) {
  const repo = tempRepo();
  const remote = tempDir();
  git(remote, "init", "-q", "--bare");
  git(repo, "remote", "add", "origin", remote);
  apply(
    repo,
    plan(
      readRepoState(repo),
      { ...answers, ...chosen },
      { interactive: false, templates },
    ).ops.filter(({ kind }) => kind !== "git-commit"),
  );
  commit(repo, files);
  expect(git(repo, "push", "-q", "--no-verify", "origin", "main").status).toBe(0);
  git(repo, "switch", "-qc", "feat/x");
  commit(repo, {});
  return { repo, remote, log: join(tempDir(), "log") };
}

const linesOf = (file: string) =>
  existsSync(file) ? readFileSync(file, "utf8").split("\n").filter(Boolean) : [];
const branchesOf = (remote: string) =>
  git(remote, "branch", "--format=%(refname:short)").out.trim().split("\n");

describe("push checks", () => {
  it("run each command exactly as written, and read it back unchanged", () => {
    const words = [
      `"a" 'b' $HOME \${HOME} $(echo c) \`echo d\``,
      "\\",
      '\\\\n \\$x \\" \\`',
      "a!b !! #c",
      "$& $1 $$ {{protected}}",
      "é 語 🚀 \u2028 \u00a0x",
      "EOF",
      "a; b && c | d > e",
    ];
    const ciCommands = [
      ...words.map((word) => `printf '%s\\n' '${word.replaceAll("'", "'\\''")}' >> log`),
      `x="\\$y"; printf '%s\\n' "$x \`printf e\`" >> log # "end`,
      `-x || printf 'dash\\n' >> log`,
    ];
    const { repo } = setup({ ciCommands });
    const update = () =>
      plan(
        readRepoState(repo),
        { ...answers, ciCommands: readRepoState(repo).managedPushCommands! },
        { interactive: false, templates },
      ).ops.filter(({ kind }) => kind === "update");
    expect(readRepoState(repo).managedPushCommands).toEqual(ciCommands);
    expect(update()).toEqual([]);

    const sha = git(repo, "rev-parse", "HEAD").out.trim();
    const line = `refs/heads/feat/x ${sha} refs/heads/feat/x ${"0".repeat(40)}\n`;
    const shells = ["dash", "bash"].filter((shell) => run(repo, shell, ["-c", ":"]).status === 0);
    for (const shell of shells) {
      rmSync(join(repo, "log"), { force: true });
      const { status, out } = run(repo, "sh", [
        "-c",
        `printf '%s' "$1" | ${shell} .githooks/pre-push origin url`,
        "sh",
        line,
      ]);
      expect(status, `${shell}: ${out}`).toBe(0);
      expect(readFileSync(join(repo, "log"), "utf8"), shell).toBe(
        [...words, "$y e", "dash", ""].join("\n"),
      );
    }
  });

  it("stop the push at the first command that fails, and name it", () => {
    const { repo, remote, log } = setup({
      ciCommands: [`echo one >> LOG`, "false; true", "echo three >> LOG"],
    });
    const hook = join(repo, ".githooks/pre-push");
    writeFileSync(hook, readFileSync(hook, "utf8").replaceAll("LOG", log));
    const failed = push(repo, "feat/x");
    expect(failed.status).not.toBe(0);
    expect(failed.out).toContain("pre-push: 'false; true' failed, so nothing was pushed.");
    expect(linesOf(log)).toEqual(["one"]);
    expect(branchesOf(remote)).toEqual(["main"]);

    writeFileSync(hook, readFileSync(hook, "utf8").replace("false; true", "true"));
    expect(push(repo, "feat/x").status).toBe(0);
    expect(linesOf(log)).toEqual(["one", "one", "three"]);
    expect(branchesOf(remote)).toEqual(["feat/x", "main"]);
    expect(push(repo, ":feat/x").status).toBe(0);
    expect(linesOf(log)).toHaveLength(3);
  });

  it("never let a push to a protected branch through, whatever the commands do", () => {
    const { repo, remote } = setup({ ciCommands: ["cat; touch ran"] });
    const before = git(remote, "rev-parse", "main").out;
    const blocked = push(repo, "feat/x", "feat/x:main", "feat/x:feat/y");
    expect(blocked.status).not.toBe(0);
    expect(blocked.out).toContain("pre-push: 'main' is protected.");
    expect(git(remote, "rev-parse", "main").out).toBe(before);
    expect(existsSync(join(repo, "ran"))).toBe(false);
  });

  it("keep a command that makes its own repo out of this one, and give it no input", () => {
    const { repo, log } = setup({
      ciCommands: [
        "cat > input",
        "mkdir own && cd own && git init -q && git commit -q --allow-empty -m 'feat: from a test'",
      ],
    });
    const linked = join(dirname(log), "linked");
    git(repo, "worktree", "add", "-q", linked, "-b", "feat/linked");
    const before = git(linked, "rev-parse", "HEAD").out;
    const pushed = push(linked, "feat/linked");
    expect(git(linked, "rev-parse", "HEAD").out).toBe(before);
    expect(pushed.status, pushed.out).toBe(0);
    expect(readFileSync(join(linked, "input"), "utf8")).toBe("");
    expect(git(join(linked, "own"), "log", "--format=%s").out).toBe("feat: from a test\n");
  });

  it("name what differs between the working tree and a pushed commit, and still run", () => {
    const { repo } = setup({ ciCommands: ["true"] }, { "a.txt": "a\n" });
    expect(push(repo, "feat/x").out).toBe("pre-push: running true\n");
    commit(repo, { "b.txt": "b\n" });
    writeFileSync(join(repo, "a.txt"), "changed\n");
    writeFileSync(join(repo, "é new.txt"), "new\n");
    const { status, out } = push(repo, "feat/x");
    expect(status).toBe(0);
    expect(out).toMatch(
      /differs from what you push to 'feat\/x'.*:\n  a\.txt\n  é new\.txt\npre-push: running true\n/,
    );
  });

  it("block only the orphan pages a push adds, going by the pushed commit", () => {
    const { repo } = setup({ docsChecks: ["orphans"] }, { "docs/old.md": page() });
    const first = push(repo, "feat/x");
    expect(first.status, first.out).toBe(0);
    expect(first.out).toMatch(/warning: .*\n  docs\/old\.md\n/);

    commit(repo, { "docs/new.md": page() });
    writeFileSync(join(repo, "docs/old.md"), page("[new](./new.md)"));
    git(repo, "add", "-A");
    for (const ref of ["feat/x", "feat/x:feat/y"]) {
      const { status, out } = push(repo, ref);
      expect(status).not.toBe(0);
      expect(out).toMatch(/warning: .*\n  docs\/old\.md\n/);
      expect([...out.matchAll(/^  (\S+)\n    →/gm)].map(([, file]) => file)).toEqual([
        "docs/new.md",
      ]);
    }

    git(repo, "reset", "-q");
    git(repo, "update-ref", "-d", "refs/remotes/origin/main");
    const noBase = push(repo, "main:feat/z");
    expect(noBase.status).not.toBe(0);
    expect(noBase.out).toMatch(/docs\/old\.md\n    →/);
  });

  it("run only the checks that don't run at commit, and need Node", () => {
    const { repo } = setup({
      docsChecks: [...DOCS_CHECKS],
      architectureChecks: true,
      regressionTests: true,
    });
    for (const name of [
      "check-docs",
      "check-doc-size",
      "check-doc-samples",
      "check-docs-budget",
      "check-architecture",
      "check-safety",
    ]) {
      writeFileSync(
        join(repo, `.githooks/${name}.mjs`),
        `import { readFileSync } from "node:fs";\nconsole.log("${name}", process.argv[2], readFileSync(0, "utf8").trim());\n`,
      );
    }
    const checks = (env = {}) =>
      run(repo, "/bin/sh", ["-c", "echo 'commit base' | /bin/sh .githooks/run-checks --push"], env);
    expect(checks()).toEqual({
      status: 0,
      out: "check-docs --push commit base\ncheck-doc-samples --all \ncheck-safety --all \n",
    });

    const bin = tempDir();
    symlinkSync(run(repo, "sh", ["-c", "command -v git"]).out.trim(), join(bin, "git"));
    expect(checks({ PATH: bin })).toEqual({
      status: 1,
      out: "run-checks: Node isn't installed, and these need it: check-docs check-doc-samples check-safety\n",
    });
  });

  it("run from a project's own pre-push, which still gets its full input", () => {
    const { repo, log } = setup({});
    git(repo, "config", "core.hooksPath", ".husky");
    mkdirSync(join(repo, ".husky"));
    writeFileSync(join(repo, ".husky/pre-push"), `#!/bin/sh\ncat >> '${log}'\n`);
    const planned = plan(
      readRepoState(repo),
      { ...answers, ciCommands: ["cat; echo ran"] },
      { interactive: false, templates },
    );
    apply(repo, planned.ops);
    followChainingHelp(repo, formatPlan(planned));
    const { status, out } = push(repo, "feat/x", "feat/x:feat/y");
    expect(status, out).toBe(0);
    expect(out.match(/^ran$/gm)).toHaveLength(1);
    expect(linesOf(log)).toHaveLength(2);
    expect(push(repo, "feat/x:main").out).toContain("'main' is protected");
    expect(linesOf(log)).toHaveLength(2);
  });
});
