import { chmodSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { readSetup } from "../src/application/setup/lifecycle.ts";
import { answerSources, defaultAnswers } from "../src/domain/planning/inputs.ts";
import type { RepoState } from "../src/domain/planning/repo-state.ts";
import { isBranchName, parseBranches } from "../src/domain/rules/branches.ts";
import { readRepoState } from "../src/infrastructure/filesystem/repo-state.ts";
import { run, tempDir, tempRepo } from "./helpers.ts";

vi.setConfig({ testTimeout: 20_000 });

const state: RepoState = {
  root: "/repo",
  isGitRepo: true,
  hooksPath: undefined,
  defaultHooks: { dir: ".git/hooks", active: [] },
  hasOrigin: false,
  hasCommits: true,
  headBranch: "main",
  headCommit: undefined,
  partialCommitBlockedBy: undefined,
  existing: new Set(),
  linksAllSkills: false,
  folderName: "repo",
  packageName: undefined,
  description: undefined,
  ci: { suggested: [], node: undefined, go: false, uv: false },
  ciWorkflow: undefined,
  githubTemplates: {},
  managedProtected: ["trunk"],
  managedDocsChecks: undefined,
  managedDocsMaxBytes: undefined,
  managedArchitectureChecks: undefined,
  managedRegressionTests: undefined,
  managedPushChecks: undefined,
  managedPushCommands: undefined,
  scripts: new Map(),
  links: new Set(),
  stagedPaths: new Set(),
  unstagedScripts: new Set(),
};

afterEach(() => vi.unstubAllEnvs());

it("accepts the branch names git accepts, and no others", () => {
  const valid = [
    "main",
    "release/v1",
    "@",
    "a@",
    "a}",
    "{a",
    "a/HEAD",
    "head",
    "a/-x",
    "a./b",
    "a.LOCK",
    "a.lockb",
    "é",
    "a\u00a0b",
    "a\u2028b",
    'a"b',
    "$(a)",
    "refs/heads/main",
  ];
  const invalid = [
    "",
    "a b",
    "a\tb",
    "a\nb",
    "a\u0001b",
    "a\u007fb",
    "a..b",
    "a\u2028..b",
    "a@{b",
    "a@{u}",
    "a//b",
    "a/.b",
    "a.lock/b",
    ...[..."~^:?*[\\"].map((char) => `a${char}b`),
    "release/*",
    "-a",
    ".a",
    "/a",
    "a.",
    "a/",
    "a.lock",
    "HEAD",
  ];
  const byGit = (name: string) =>
    run(tmpdir(), "git", ["check-ref-format", "--branch", name]).status === 0;
  const names = [...valid, ...invalid];
  expect(names.filter(isBranchName)).toEqual(valid);
  expect(names.filter(byGit)).toEqual(valid);
  expect(isBranchName("@{-1}")).toBe(false);
});

describe("defaultAnswers", () => {
  it("offers a GitHub repo only on the setup page, and only when there is no origin", () => {
    expect(defaultAnswers(state, {}, true).github).toBe(true);
    expect(defaultAnswers(state, {}, false).github).toBe(false);
    expect(defaultAnswers({ ...state, hasOrigin: true }, {}, true).github).toBe(false);
  });

  it("never bakes an empty protected-branch list", () => {
    expect(parseBranches(" , ")).toHaveProperty("error");
    expect(defaultAnswers(state, { protected: "main, release" }, false).protected).toEqual([
      "main",
      "release",
    ]);
    expect(defaultAnswers(state, { protected: "," }, false).protected).toEqual(["trunk"]);
  });

  it("uses config defaults where no flag is set, and flags still win", () => {
    const config = {
      protected: ["dev"],
      github: false,
      fill: "claude" as const,
      name: "from-config",
      references: [],
    };
    const plain = { ...state, managedProtected: undefined };
    const defaults = defaultAnswers(plain, {}, true, config);
    expect(defaults).toMatchObject({
      name: "from-config",
      protected: ["dev"],
      github: false,
      fill: "claude",
    });
    expect(defaultAnswers(plain, { protected: "main", fill: "codex" }, true, config)).toMatchObject(
      {
        protected: ["main"],
        fill: "codex",
      },
    );
  });

  it("lets the project choose its docs checks over one developer's defaults", () => {
    const user = { docsChecks: ["size" as const], docsMaxBytes: 10, references: [] };
    const hooks = { ...state, managedDocsChecks: [], managedDocsMaxBytes: 20 };
    expect(defaultAnswers(state, {}, false, user)).toMatchObject({
      docsChecks: ["size"],
      docsMaxBytes: 10,
    });
    expect(defaultAnswers(hooks, {}, false, user)).toMatchObject({
      docsChecks: [],
      docsMaxBytes: 20,
    });
    expect(
      defaultAnswers(hooks, {}, false, user, { docsChecks: ["links"], docsMaxBytes: 30 }),
    ).toMatchObject({ docsChecks: ["links"], docsMaxBytes: 30 });
    expect(
      defaultAnswers(hooks, { docsChecks: "none" }, false, user, { docsChecks: ["links"] })
        .docsChecks,
    ).toEqual([]);
  });

  it("takes the commands from a flag, the project, the hooks, the user and the project's scripts, in that order", () => {
    const suggested = {
      ...state,
      ci: { ...state.ci, suggested: [{ command: "found", source: "Makefile" }] },
    };
    const hooks = { ...suggested, managedPushChecks: true, managedPushCommands: ["hook"] };
    const user = { ciCommands: ["user"], pushChecks: false, references: [] };
    const project = { ciCommands: ["project"], pushChecks: false };
    const merged = { ...user, ...project };
    expect(defaultAnswers(suggested, {}, false)).toMatchObject({
      ciCommands: ["found"],
      pushChecks: false,
    });
    expect(defaultAnswers(suggested, {}, false, user).ciCommands).toEqual(["user"]);
    expect(defaultAnswers(hooks, {}, false, user)).toMatchObject({
      ciCommands: ["hook"],
      pushChecks: true,
    });
    expect(answerSources(hooks, {}, user)).toMatchObject({
      ciCommands: "the current hooks",
      pushChecks: "the current hooks",
    });
    expect(
      defaultAnswers({ ...hooks, managedPushCommands: [] }, {}, false, user).ciCommands,
    ).toEqual([]);
    expect(defaultAnswers(hooks, {}, false, merged, project)).toMatchObject({
      ciCommands: ["project"],
      pushChecks: false,
    });
    expect(
      defaultAnswers(hooks, { ciCommands: "flag", pushChecks: true }, false, merged, project),
    ).toMatchObject({ ciCommands: ["flag"], pushChecks: true });
  });

  it("turns CI on for named commands only when they aren't for a push", () => {
    expect(defaultAnswers(state, { ciCommands: "make test" }, false).ci).toBe(true);
    expect(defaultAnswers(state, { ciCommands: "make test", pushChecks: true }, false).ci).toBe(
      false,
    );
    expect(
      defaultAnswers({ ...state, managedPushChecks: true }, { ciCommands: "make test" }, false).ci,
    ).toBe(false);
    expect(
      defaultAnswers(state, { ciCommands: "make test", pushChecks: true, ci: true }, false).ci,
    ).toBe(true);
    expect(
      readSetup(
        tempRepo(),
        { ciCommands: "make a\nmake b" },
        { interactive: false, askGithub: false },
      ),
    ).toEqual({ problem: expect.stringContaining("--ci-commands") });
  });

  it("takes the description from the project when no flag or config sets it", () => {
    const repo = tempRepo();
    const bin = tempDir();
    vi.stubEnv("PATH", `${bin}${delimiter}${process.env.PATH}`);
    const gh = (script: string) => {
      writeFileSync(join(bin, "gh"), `#!/bin/sh\n${script}\n`);
      chmodSync(join(bin, "gh"), 0o755);
    };
    const found = () => {
      const current = readRepoState(repo);
      return [
        defaultAnswers(current, {}, true).description,
        answerSources(current, {}, { references: [] }).description,
      ];
    };
    gh("echo 'From GitHub.'");
    writeFileSync(
      join(repo, "README.md"),
      "# demo\n\n[![CI](ci.svg)](ci)\n\nFrom the\nREADME.\n\n## Usage\n\nRun it.\n",
    );
    expect(found()).toEqual(["From the README.", "the README"]);
    run(repo, "git", ["remote", "add", "origin", "https://github.com/demo/demo.git"]);
    expect(found()).toEqual(["From GitHub.", "GitHub"]);
    gh("exit 1");
    expect(found()).toEqual(["From the README.", "the README"]);
    writeFileSync(
      join(repo, "README.md"),
      "# demo\n\nTODO(maintainer): What it is.\n\n## Usage\n\nRun it.\n",
    );
    expect(found()).toEqual(["", undefined]);
    writeFileSync(join(repo, "package.json"), '{ "description": "From the package." }');
    expect(found()).toEqual(["From the package.", "package.json"]);
    expect(
      defaultAnswers(readRepoState(repo), { description: "From a flag." }, true).description,
    ).toBe("From a flag.");
  });

  it("finds the project's own issue and PR templates, wherever GitHub allows them", () => {
    const repo = tempRepo();
    const found = () => readRepoState(repo).githubTemplates;
    expect(found()).toEqual({});
    run(repo, "mkdir", ["-p", ".github/ISSUE_TEMPLATE", "docs"]);
    writeFileSync(join(repo, "docs/PULL_REQUEST_TEMPLATE.md"), "");
    expect(found()).toEqual({ "pr-template": "docs/PULL_REQUEST_TEMPLATE.md" });
    writeFileSync(join(repo, ".github/ISSUE_TEMPLATE/bug.md"), "");
    expect(found()).toMatchObject({ "issue-templates": ".github/ISSUE_TEMPLATE" });
  });

  it("says where each answer came from", () => {
    const config = { protected: ["dev"], github: false, fill: "claude" as const, references: [] };
    expect(answerSources(state, { name: "flag" }, config)).toEqual({
      protected: "the current hooks",
      github: "config",
      fill: "config",
      name: "a flag",
    });
  });
});
