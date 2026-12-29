import { chmodSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { doctor, runDoctor } from "../src/application/doctor/doctor.ts";
import { apply } from "../src/application/setup/apply.ts";
import { readPlanJson } from "../src/application/setup/lifecycle.ts";
import { type Answers, plan } from "../src/domain/planning/plan.ts";
import { formatPlan } from "../src/domain/planning/summary.ts";
import { readRepoState } from "../src/infrastructure/filesystem/repo-state.ts";
import { templates } from "../src/infrastructure/filesystem/templates.ts";
import { followChainingHelp, run, tempDir, tempRepo } from "./helpers.ts";

vi.setConfig({ testTimeout: 20_000 });
afterEach(() => void vi.unstubAllEnvs());

const answers: Answers = {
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

const git = (repo: string, ...args: string[]) => run(repo, "git", args);
const hooksPath = (repo: string) => git(repo, "config", "core.hooksPath").out.trim();
const failed = (repo: string) => doctor(repo).checks.filter((check) => !check.ok);

function write(repo: string, path: string, text: string, mode = 0o644) {
  mkdirSync(dirname(join(repo, path)), { recursive: true });
  writeFileSync(join(repo, path), text);
  chmodSync(join(repo, path), mode);
}

function init(repo: string) {
  const planned = plan(readRepoState(repo), answers, { interactive: false, templates });
  apply(repo, planned.ops, () => 0);
  return formatPlan(planned);
}

function repoWithHistory() {
  const repo = tempRepo();
  git(repo, "commit", "-q", "--allow-empty", "-m", "feat: start");
  git(repo, "switch", "-qc", "feat/x");
  git(repo, "commit", "-q", "--allow-empty", "-m", "feat: more");
  return repo;
}

function bareRemote(repo: string, name: string) {
  const dir = tempDir();
  git(dir, "init", "-q", "--bare");
  git(repo, "remote", "add", name, dir);
}

describe("hooks in the default hooks folder", () => {
  it("stay on, and the plan and the doctor name them", () => {
    const repo = repoWithHistory();
    const log = join(tempDir(), "log");
    write(repo, ".git/hooks/pre-push", `#!/bin/sh\necho ran >> '${log}'\n`, 0o755);
    write(repo, ".git/hooks/post-merge", "#!/bin/sh\n", 0o755);
    write(repo, ".git/hooks/pre-rebase", "#!/bin/sh\n");
    write(repo, ".git/hooks/post-commit.bak", "#!/bin/sh\n", 0o755);
    write(repo, "package.json", "{}\n");
    bareRemote(repo, "origin");
    const planned = init(repo);
    expect(hooksPath(repo)).toBe("");
    expect(planned).toContain(".git/hooks has hooks of your own (post-merge, pre-push)");
    expect(git(repo, "push", "-q", "origin", "feat/x").status).toBe(0);
    expect(readFileSync(log, "utf8")).toBe("ran\n");
    expect(failed(repo)).toMatchObject([{ label: expect.stringContaining(".git/hooks") }]);
    expect(runDoctor(repo).text).not.toContain("git config core.hooksPath .githooks");
  });

  it("don't count when none of them would run", () => {
    const repo = repoWithHistory();
    write(repo, ".git/hooks/pre-push", "#!/bin/sh\n");
    write(repo, ".git/hooks/pre-push.sample", "#!/bin/sh\n", 0o755);
    init(repo);
    expect(hooksPath(repo)).toBe(".githooks");
    expect(doctor(repo).notes.filter((note) => note.includes("no longer runs"))).toEqual([]);
  });

  it("are found from a worktree and in a submodule", () => {
    const repo = repoWithHistory();
    write(repo, ".git/hooks/pre-push", "#!/bin/sh\n", 0o755);
    const worktree = join(tempDir(), "linked");
    expect(git(repo, "worktree", "add", "-q", worktree, "-b", "feat/linked").status).toBe(0);
    init(worktree);
    expect(hooksPath(worktree)).toBe("");

    const parent = tempRepo();
    expect(
      git(parent, "-c", "protocol.file.allow=always", "submodule", "--quiet", "add", repo, "sub")
        .status,
    ).toBe(0);
    write(parent, ".git/modules/sub/hooks/post-merge", "#!/bin/sh\n", 0o755);
    expect(init(join(parent, "sub"))).toContain("(post-merge)");
    expect(hooksPath(join(parent, "sub"))).toBe("");
  });

  it("count when git init would copy them from the developer's template", () => {
    const template = tempDir();
    write(template, "hooks/pre-commit", "#!/bin/sh\n", 0o755);
    vi.stubEnv("GIT_TEMPLATE_DIR", template);
    const dir = tempDir();
    const planned = init(dir);
    expect(planned).toContain(".git/hooks has hooks of your own (pre-commit)");
    expect(existsSync(join(dir, ".git/hooks/pre-commit"))).toBe(true);
    expect(hooksPath(dir)).toBe("");
  });

  it("are reported by the doctor, and nothing changes, when an earlier init turned them off", () => {
    const repo = repoWithHistory();
    init(repo);
    write(repo, ".git/hooks/pre-push", "#!/bin/sh\n", 0o755);
    expect(failed(repo)).toEqual([]);
    expect(doctor(repo).notes).toContainEqual(
      expect.stringMatching(/\.git\/hooks.*pre-push.*git config --unset core\.hooksPath/s),
    );
    expect(hooksPath(repo)).toBe(".githooks");
  });
});

it("a core.hooksPath set for every repo is left alone in a new repo too", () => {
  const [hooks, dir, repo] = [tempDir(), tempDir(), tempRepo()];
  const log = join(tempDir(), "log");
  write(hooks, "pre-commit", `#!/bin/sh\necho ran >> '${log}'\n`, 0o755);
  const globalConfig = join(tempDir(), "gitconfig");
  writeFileSync(globalConfig, `[core]\n\thooksPath = ${hooks}\n`);
  vi.stubEnv("GIT_CONFIG_GLOBAL", globalConfig);
  const notes = (root: string) => {
    const planned = readPlanJson(root, { gitInit: true });
    if ("problem" in planned) throw new Error(planned.problem);
    return (JSON.parse(planned.json) as { notes: string[] }).notes;
  };
  expect(notes(repo)).toEqual([expect.stringContaining(`core.hooksPath is already '${hooks}'`)]);
  expect(notes(dir)).toEqual(notes(repo));

  const planned = init(dir);
  expect(readFileSync(log, "utf8")).toBe("ran\n");
  expect(git(dir, "config", "--local", "core.hooksPath").out).toBe("");
  expect(failed(dir)[0]?.label).toContain(`${hooks}, and they don't call`);
  followChainingHelp(dir, planned);
  expect(failed(dir)).toEqual([]);
});

it.each([".git/hooks", ".husky"])(
  "following the printed lines in %s runs both sets of hooks, each with its full input",
  (dir) => {
    const repo = repoWithHistory();
    if (dir === ".husky") git(repo, "config", "core.hooksPath", dir);
    const log = join(tempDir(), "log");
    const input = () => readFileSync(log, "utf8");
    write(repo, `${dir}/pre-push`, `#!/bin/sh\ncat > '${log}'\n`, 0o755);
    bareRemote(repo, "before");
    bareRemote(repo, "after");
    const refs = ["feat/x", "feat/x:feat/y"];
    git(repo, "push", "-q", "before", ...refs);
    const expected = input();
    expect(expected.trim().split("\n")).toHaveLength(2);

    const planned = init(repo);
    expect(failed(repo)[0]?.label).toContain(`${dir}, and they don't call`);
    followChainingHelp(repo, planned);
    expect(failed(repo)).toEqual([]);

    rmSync(log);
    expect(git(repo, "push", "-q", "after", ...refs)).toEqual({ status: 0, out: "" });
    expect(input()).toBe(expected);
    expect(git(repo, "push", "-q", "after", ...refs).status).toBe(0);
    expect(input()).toBe("");
    rmSync(log);
    const toMain = git(repo, "push", "-q", "after", "feat/x:main");
    expect(toMain.status).not.toBe(0);
    expect(toMain.out).toContain("'main' is protected");
    expect(existsSync(log)).toBe(false);

    expect(git(repo, "commit", "--allow-empty", "-m", "not conventional").out).toContain(
      "not a conventional commit",
    );
    write(repo, "key.txt", `AKIA${"A".repeat(16)}\n`);
    git(repo, "add", "key.txt");
    expect(git(repo, "commit", "-m", "feat: add key").out).toContain("AWS access key");
    git(repo, "rm", "-qf", "key.txt");
    expect(git(repo, "commit", "-q", "--allow-empty", "-m", "feat: even more").status).toBe(0);

    rmSync(join(repo, ".githooks"), { recursive: true });
    expect(
      git(repo, "commit", "-q", "--allow-empty", "-m", "a branch without .githooks").status,
    ).toBe(0);
    expect(git(repo, "push", "-q", "after", "feat/x").status).toBe(0);
  },
);
