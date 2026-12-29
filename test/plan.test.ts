import { describe, expect, it } from "vitest";
import {
  type Config,
  formatConfigError,
  loadConfig,
  mergeConfigs,
  parseConfig,
  type Reference,
} from "../src/domain/config/config.ts";
import { AGENTS } from "../src/domain/planning/agents.ts";
import { GITHUB_FILES } from "../src/domain/planning/github-files.ts";
import { type Answers, githubRepoName, plan as planFor } from "../src/domain/planning/plan.ts";
import type { RepoState } from "../src/domain/planning/repo-state.ts";
import { SKILLS } from "../src/domain/planning/skills.ts";
import { formatPlan } from "../src/domain/planning/summary.ts";
import {
  planRefLines,
  planRefs,
  referencesSection,
  refsReadme,
  type RefsState,
} from "../src/domain/references/references.ts";
import { sameSource } from "../src/domain/references/same-source.ts";
import { templates } from "../src/infrastructure/filesystem/templates.ts";

const state = (overrides: Partial<RepoState> = {}): RepoState => ({
  root: "/repo",
  isGitRepo: true,
  hooksPath: undefined,
  defaultHooks: { dir: ".git/hooks", active: [] },
  hasOrigin: false,
  hasCommits: true,
  headBranch: "feat/x",
  headCommit: "c0ffee",
  branches: [],
  partialCommitBlockedBy: undefined,
  existing: new Set(),
  linksAllSkills: false,
  folderName: "repo",
  packageName: undefined,
  description: undefined,
  ci: { suggested: [], node: undefined, go: false, uv: false },
  ciWorkflow: undefined,
  githubTemplates: {},
  managedProtected: undefined,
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
  ...overrides,
});
const answers: Answers = {
  name: "demo",
  description: "A demo.",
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
const plan = (s: RepoState, a: Answers, opts: { interactive?: boolean; config?: Config } = {}) =>
  planFor(s, a, { interactive: opts.interactive ?? false, templates, config: opts.config }).ops;
const byPath = (ops: ReturnType<typeof plan>) =>
  new Map(ops.flatMap((op) => ("path" in op ? [[op.path, op]] : [])));

describe("plan", () => {
  it("writes the GitHub files that were chosen, with the labels they need", () => {
    const created = (githubFiles: Answers["githubFiles"], overrides = {}) =>
      plan(state(overrides), { ...answers, githubFiles }).flatMap((op) =>
        op.kind === "create" && op.path.startsWith(".github/") ? [op.path] : [],
      );
    expect(created([])).toEqual([]);
    expect(created(["pr-template", "pr-title"])).toEqual([
      ".github/pull_request_template.md",
      ".github/workflows/pr-title.yml",
    ]);
    expect(created(["pr-size"])).toEqual([
      ".github/workflows/pr-size.yml",
      ".github/workflows/labels.yml",
    ]);
    const own = { githubTemplates: { "issue-templates": ".github/ISSUE_TEMPLATE" } };
    expect(created(["issue-templates"], own)).toEqual([]);
    const ownCi = { ciWorkflow: { path: ".github/workflows/ci.yml", text: "" } };
    expect(created(["issue-templates"], { ...own, ...ownCi })).toEqual([
      ".github/workflows/labels.yml",
    ]);
    expect(created([...GITHUB_FILES]).filter((path) => path.includes("workflows"))).toEqual(
      ["pr-title", "pr-size", "stale-needs-info", "labels"].map(
        (name) => `.github/workflows/${name}.yml`,
      ),
    );
    expect(plan(state(own), { ...answers, githubFiles: ["issue-templates"] })).toContainEqual({
      kind: "skip",
      owner: "human",
      path: ".github/ISSUE_TEMPLATE",
      reason: "exists",
    });
  });

  it("creates the labels of new issue templates without a workflow only while CI is off, after the GitHub repo", () => {
    const labels = (overrides: Partial<Answers>, repo: Partial<RepoState> = {}) =>
      plan(state(repo), {
        ...answers,
        github: true,
        githubFiles: ["issue-templates"],
        ...overrides,
      }).flatMap((op) => ("labels" in op ? [[op.kind, op.labels?.map(({ name }) => name)]] : []));
    const names = ["bug", "enhancement", "prd"];
    expect(labels({})).toEqual([["github-labels", names]]);
    expect(
      plan(state(), { ...answers, github: true, githubFiles: ["issue-templates"] })
        .slice(-2)
        .map(({ kind }) => kind),
    ).toEqual(["github-repo", "github-labels"]);
    expect(labels({ github: false })).toEqual([["warn", names]]);
    expect(labels({}, { hasOrigin: true })).toEqual([["warn", names]]);
    expect(labels({ ci: true })).toEqual([]);
    expect(labels({}, { ciWorkflow: { path: ".github/workflows/ci.yml", text: "" } })).toEqual([]);
    expect(labels({ githubFiles: ["issue-templates", "stale-issues"] })).toEqual([]);
    expect(labels({ githubFiles: ["pr-template"] })).toEqual([]);
    expect(
      labels({}, { githubTemplates: { "issue-templates": ".github/ISSUE_TEMPLATE" } }),
    ).toEqual([]);
  });

  it("writes only the skills that were chosen, and keeps pr-shepherd from starting on its own", () => {
    const written = (skills: Answers["skills"], existing: string[] = []) =>
      new Map(
        plan(state({ existing: new Set(existing) }), { ...answers, skills }).flatMap((op) =>
          op.kind === "create" && op.path.includes("skills/") && !op.path.includes("fill-docs")
            ? [[op.path, op.content]]
            : [],
        ),
      );
    expect([...written([]).keys()]).toEqual([]);
    expect([...written(["test-audit"]).keys()]).toEqual([".agents/skills/test-audit/SKILL.md"]);
    expect([...written(["test-audit"], [".agents/skills/test-audit/SKILL.md"]).keys()]).toEqual([]);
    const link = {
      kind: "link",
      owner: "human",
      path: ".claude/skills/test-audit",
      target: "../../.agents/skills/test-audit",
    };
    expect(
      plan(state(), { ...answers, skills: ["test-audit", "test-audit"] }).filter(
        (op) => op.kind === "link" && op.path === link.path,
      ),
    ).toEqual([link]);
    expect(
      byPath(
        plan(state({ existing: new Set([link.path]) }), { ...answers, skills: ["test-audit"] }),
      ).get(link.path)?.kind,
    ).toBe("skip");
    const shepherd = written(["pr-shepherd"]);
    expect(shepherd.get(".agents/skills/pr-shepherd/SKILL.md")).toContain(
      "\ndisable-model-invocation: true\n",
    );
    expect(shepherd.get(".agents/skills/pr-shepherd/agents/openai.yaml")).toContain(
      "allow_implicit_invocation: false",
    );
  });

  it("writes a CI workflow only when asked, and never over the project's own", () => {
    const path = ".github/workflows/ci.yml";
    expect(byPath(plan(state(), answers)).has(path)).toBe(false);
    expect(byPath(plan(state(), { ...answers, ci: true })).get(path)?.kind).toBe("create");
    const own = (text: string) =>
      plan(state({ ciWorkflow: { path, text } }), { ...answers, ci: true });
    expect(byPath(own("")).get(path)?.kind).toBe("skip");
    expect(
      own("").some((op) => op.kind === "warn" && op.message.includes("run-checks --all")),
    ).toBe(true);
    expect(own("sh .githooks/run-checks --all").some((op) => op.kind === "warn")).toBe(false);
  });

  it("creates every file in a fresh repo and turns the hooks on", () => {
    const ops = plan(state(), answers);
    expect(ops.filter((op) => op.kind === "create").map((op) => op.path)).toEqual([
      "AGENTS.md",
      "CLAUDE.md",
      "README.md",
      "docs/PROJECT.md",
      "docs/internals/00_glossary.md",
      "docs/internals/01_architecture.md",
      "docs/internals/02_testing.md",
      "docs/internals/03_scripts.md",
      "docs/internals/adr/README.md",
      "docs/operations/00_development.md",
      "docs/user/README.md",
      "docs/docs-map",
      ".agents/skills/fill-docs/SKILL.md",
      ".gitignore",
      ".githooks/pre-commit",
      ".githooks/commit-msg",
      ".githooks/pre-push",
      ".githooks/run-checks",
      ".githooks/check-secrets",
      ".githooks/.gitattributes",
    ]);
    expect(ops).toContainEqual({
      kind: "git-config",
      owner: "human",
      key: "core.hooksPath",
      value: ".githooks",
    });
    expect(ops.some((op) => op.kind === "git-init")).toBe(false);
  });

  it("fills the wizard answers and leaves no {{placeholders}}", () => {
    const files = byPath(plan(state(), answers));
    const agents = files.get("AGENTS.md");
    expect(agents?.kind === "create" && agents.content).toContain("# demo\n\nA demo.");
    expect(agents?.kind === "create" && agents.content).toContain("(`main`, `master`)");
    expect(files.get("CLAUDE.md")).toMatchObject({ content: "@AGENTS.md\n" });
    for (const op of files.values())
      if (op.kind === "create") expect(op.content).not.toMatch(/\{\{\w+\}\}/);
  });

  it("leaves a TODO when there is no description", () => {
    const agents = byPath(plan(state(), { ...answers, description: " " })).get("AGENTS.md");
    expect(agents?.kind === "create" && agents.content).toMatch(
      /# demo\n\nTODO\(maintainer\): One or two sentences/,
    );
  });

  it("skips human-owned files that exist and updates managed hooks", () => {
    const files = byPath(
      plan(
        state({ existing: new Set(["AGENTS.md", "docs/docs-map", ".githooks/commit-msg"]) }),
        answers,
      ),
    );
    expect(files.get("AGENTS.md")).toEqual({
      kind: "skip",
      owner: "human",
      path: "AGENTS.md",
      reason: "exists",
    });
    expect(files.get("docs/docs-map")?.kind).toBe("skip");
    expect(files.get(".githooks/commit-msg")).toMatchObject({ kind: "update", owner: "managed" });
    expect(files.get(".githooks/pre-push")?.kind).toBe("create");
  });

  it("leaves a developer's own pre-commit alone and says how to run the checks from it", () => {
    const path = ".githooks/pre-commit";
    const ops = plan(
      state({
        existing: new Set([path]),
        scripts: new Map([[path, { content: "#!/bin/sh\necho mine\n", executable: true }]]),
      }),
      answers,
    );
    expect(byPath(ops).get(path)).toMatchObject({ kind: "skip", owner: "human" });
    expect(ops).toContainEqual({
      kind: "warn",
      message: expect.stringContaining("sh .githooks/run-checks || exit 1"),
    });
  });

  it("bakes the protected branches into the hooks", () => {
    const hook = byPath(plan(state(), { ...answers, protected: ["main", "release"] })).get(
      ".githooks/pre-push",
    );
    expect(hook?.kind === "create" && hook.content).toContain('PROTECTED="main release"');
  });

  it("adds docs-map rules only for script files the repo has", () => {
    const map = byPath(
      plan(state({ existing: new Set(["package.json", "justfile"]) }), answers),
    ).get("docs/docs-map");
    const rules =
      map?.kind === "create"
        ? String(map.content)
            .split("\n")
            .filter((l) => l && !l.startsWith("#"))
        : [];
    expect(rules).toEqual([
      "package.json docs/internals/03_scripts.md",
      "justfile docs/internals/03_scripts.md",
    ]);
  });

  it("adds an outside skill whole, or leaves the project's folder of that name alone", () => {
    const outsideSkills = [
      {
        name: "mine",
        source: "~/mine",
        files: [{ path: "SKILL.md", content: new Uint8Array([35]), executable: false }],
      },
      { name: "gone", source: "~/gone", problem: "no such folder" },
      { name: "unticked", source: "~/unticked", files: [] },
    ];
    const chosen = { ...answers, skills: ["mine", "gone"], outsideSkills };
    const link = {
      kind: "link",
      owner: "human",
      path: ".claude/skills/mine",
      target: "../../.agents/skills/mine",
    };
    const fresh = plan(state(), chosen);
    expect(fresh).toContainEqual(
      expect.objectContaining({
        kind: "create",
        path: ".agents/skills/mine/SKILL.md",
        source: "~/mine",
      }),
    );
    expect(fresh).toContainEqual(link);
    expect(fresh).toContainEqual({
      kind: "warn",
      message: expect.stringContaining("no such folder"),
    });
    expect(JSON.stringify(fresh)).not.toMatch(/skills\/(gone\/|unticked)/);
    const taken = plan(state({ existing: new Set([".agents/skills/mine"]) }), chosen);
    expect(taken.filter((op) => "path" in op && op.path.includes("skills/mine"))).toEqual([
      { kind: "skip", owner: "human", path: ".agents/skills/mine", reason: "exists" },
      link,
    ]);
  });

  it("shows who owns everything it touches, within 80 columns", () => {
    const own = ".githooks/pre-commit";
    const existing = new Set(["AGENTS.md", own, ".githooks/commit-msg"]);
    const scripts = new Map([[own, { content: "#!/bin/sh\n", executable: true }]]);
    const chosen = {
      ...answers,
      skills: [...SKILLS],
      fill: "codex" as const,
      context: "Mine.",
      github: true,
    };
    const planned = planFor(
      state({ hasCommits: false, headBranch: "x", existing, scripts }),
      chosen,
      { interactive: false, templates },
    );
    const lines = formatPlan(planned).split("\n");
    expect(lines).toEqual(
      expect.arrayContaining([
        "git    human     make main the first branch (no commits yet)",
        "skip   human     AGENTS.md (exists)",
        "create human     CLAUDE.md",
        "skip   human     .githooks/pre-commit (not managed by init-bruv)",
        "update managed   .githooks/commit-msg",
        "create managed   .githooks/pre-push",
        "git    human     config core.hooksPath .githooks",
      ]),
    );
    expect(planned.ops.filter((op) => !("owner" in op)).map((op) => op.kind)).toEqual(["warn"]);
    const notes = planned.ops.flatMap((op) => (op.kind === "warn" ? op.message.split("\n") : []));
    expect(
      lines.filter((line) => line.length > 80 && !notes.some((note) => line.endsWith(note))),
    ).toEqual([]);
  });

  it("plans git init outside a git repo", () => {
    expect(plan(state({ isGitRepo: false }), answers)[0]).toEqual({
      kind: "git-init",
      owner: "human",
      branch: "main",
    });
  });

  it("leaves a foreign core.hooksPath alone and explains how to chain", () => {
    const ops = plan(state({ hooksPath: ".husky" }), answers);
    expect(ops.some((op) => op.kind === "git-config")).toBe(false);
    const warn = ops.find((op) => op.kind === "warn");
    expect(warn?.kind === "warn" && warn.message).toContain(
      '  .husky/commit-msg\n    [ ! -e .githooks/commit-msg ] || .githooks/commit-msg "$1" || exit 1',
    );
  });

  it("does nothing to core.hooksPath when it is already ours", () => {
    expect(
      plan(state({ hooksPath: "./.githooks/" }), answers).some(
        (op) => op.kind === "git-config" || op.kind === "warn",
      ),
    ).toBe(false);
  });

  it("creates a private GitHub repo only when asked and there is no origin", () => {
    expect(plan(state(), answers).some((op) => op.kind === "github-repo")).toBe(false);
    expect(plan(state(), { ...answers, github: true }).at(-1)).toEqual({
      kind: "github-repo",
      owner: "human",
      name: "demo",
      description: "A demo.",
      push: false,
    });
    const ops = plan(state({ hasOrigin: true }), { ...answers, github: true });
    expect(ops.some((op) => op.kind === "github-repo")).toBe(false);
    expect(ops.some((op) => op.kind === "warn" && op.message.includes("origin"))).toBe(true);
  });

  it("turns a package name into a valid GitHub repo name", () => {
    expect(githubRepoName("@scope/my pkg")).toBe("my-pkg");
    expect(githubRepoName("demo.js_x-1")).toBe("demo.js_x-1");
  });

  it("reports a root GLOSSARY.md without touching it", () => {
    const ops = plan(state({ existing: new Set(["GLOSSARY.md"]) }), answers);
    expect(ops.some((op) => op.kind === "warn" && op.message.includes("GLOSSARY.md"))).toBe(true);
    expect(byPath(ops).has("GLOSSARY.md")).toBe(false);
  });

  it("keeps an existing .gitignore out of the first commit and says so", () => {
    const existing = new Set([".gitignore"]);
    const ops = plan(state({ hasCommits: false, existing }), answers);
    expect(byPath(ops).get(".gitignore")).toEqual({
      kind: "skip",
      owner: "human",
      path: ".gitignore",
      reason: "exists",
    });
    const commit = ops.find((op) => op.kind === "git-commit");
    expect(commit?.kind === "git-commit" && commit.paths).not.toContain(".gitignore");
    const mentions = (o: typeof ops) =>
      o.some((op) => op.kind === "warn" && op.message.includes(".gitignore"));
    expect(mentions(ops)).toBe(true);
    expect(mentions(plan(state({ existing }), answers))).toBe(false);
  });

  it("never commits or switches branches in a repo with history", () => {
    expect(
      plan(state(), answers).some((op) => op.kind === "git-commit" || op.kind === "git-branch"),
    ).toBe(false);
  });

  it("commits only what it wrote in a repo with history when asked, and never pushes it", () => {
    const commit = { message: "chore: set up" };
    const planned = plan(state(), { ...answers, commit, docsChecks: ["budget"], github: true });
    expect(planned.find((op) => op.kind === "git-commit")).toEqual({
      kind: "git-commit",
      owner: "human",
      branch: "feat/x",
      isFirst: false,
      head: "c0ffee",
      paths: planned.flatMap((op) => (op.kind === "create" || op.kind === "link" ? [op.path] : [])),
      message: "chore: set up\n\nDocs-Skip: first setup creates the project docs",
    });
    expect(planned.at(-1)).toMatchObject({ kind: "github-repo", push: false });

    const written = planned.flatMap((op) => (op.kind === "create" ? [op] : []));
    const scripts = new Map(
      written.flatMap((op) =>
        op.executable ? [[op.path, { content: String(op.content), executable: true }]] : [],
      ),
    );
    const setUp = {
      headBranch: "main",
      existing: new Set(planned.flatMap((op) => ("path" in op ? [op.path] : []))),
      scripts,
    };
    const again = planFor(
      state(setUp),
      { ...answers, commit, docsChecks: ["budget"] },
      { interactive: false, templates },
    );
    expect(again.ops.some((op) => op.kind === "git-commit")).toBe(false);
    expect(again.commitConflicts).toEqual([]);
  });

  it.each<[string, Partial<RepoState>, string]>([
    ["on a protected branch", { headBranch: "master" }, "master is a protected branch"],
    ["on a detached HEAD", { headBranch: undefined }, "HEAD is detached"],
    ["during a merge", { partialCommitBlockedBy: "merge" }, "A merge is in progress"],
  ])("stops a requested commit %s, and only a requested one", (_, repo, reason) => {
    const conflicts = (a: Partial<Answers>) =>
      planFor(state(repo), { ...answers, ...a }, { interactive: false, templates }).commitConflicts;
    expect(conflicts({ commit: { message: "chore: set up" } })).toEqual([
      expect.stringContaining(reason),
    ]);
    expect(conflicts({})).toEqual([]);
  });

  it("plans a new branch only on a protected branch, and only when allowed", () => {
    const target = (headBranch: string, newBranch: boolean) =>
      plan(state({ headBranch, branches: ["main", "feat/x", "chores", "chore/init-bruv-2"] }), {
        ...answers,
        commit: { message: "chore: set up", newBranch },
      }).find((op) => op.kind === "git-commit");
    expect(target("main", true)).toMatchObject({
      branch: "chore/init-bruv",
      newBranchFrom: "main",
      head: "c0ffee",
    });
    for (const commit of [target("feat/x", true), target("feat/x", false)]) {
      expect(commit).toMatchObject({ branch: "feat/x" });
      expect(commit).not.toHaveProperty("newBranchFrom");
    }
  });

  it.each<[string, Partial<RepoState>, Partial<Answers>, string]>([
    ["exists", { branches: ["main", "chore/init-bruv"] }, {}, "chore/init-bruv already exists"],
    ["clashes with a parent", { branches: ["chore"] }, {}, "clash with your branch chore."],
    [
      "clashes with a child",
      { branches: ["chore/init-bruv/a"] },
      {},
      "clash with your branch chore/init-bruv/a.",
    ],
    [
      "differs from a branch only in case",
      { branches: ["Chore/init-bruv"] },
      {},
      "clash with your branch Chore/init-bruv.",
    ],
    ["is protected", {}, { protected: ["main", "chore/init-bruv"] }, "would be protected too"],
    ["would start during a merge", { partialCommitBlockedBy: "merge" }, {}, "A merge is in"],
    ["would start from a detached HEAD", { headBranch: undefined }, {}, "HEAD is detached"],
  ])("stops when the new branch %s", (_, repo, changed, reason) => {
    const commit = { message: "chore: set up", newBranch: true };
    const { commitConflicts } = planFor(
      state({ headBranch: "main", ...repo }),
      { ...answers, ...changed, commit },
      { interactive: false, templates },
    );
    expect(commitConflicts).toEqual([expect.stringContaining(reason)]);
  });

  it("commits what it wrote as the first commit on the main protected branch of an empty repo", () => {
    const ops = plan(
      state({ hasCommits: false, headBranch: "chore/init-bruv", existing: new Set(["AGENTS.md"]) }),
      answers,
    );
    expect(ops[0]).toEqual({ kind: "git-branch", owner: "human", branch: "main" });
    const commit = ops.find((op) => op.kind === "git-commit");
    expect(commit).toMatchObject({
      branch: "main",
      message: "chore: initialize agent docs and git rules",
    });
    expect(commit?.kind === "git-commit" && commit.paths).toContain(".githooks/pre-push");
    expect(commit?.kind === "git-commit" && commit.paths).not.toContain("AGENTS.md");
  });

  it("still commits up-to-date hooks when an earlier init commit never happened", () => {
    const first = plan(state({ hasCommits: false }), answers);
    const written = first.flatMap((op) => (op.kind === "create" ? [op] : []));
    const scripts = new Map(
      written.flatMap((op) =>
        op.executable ? [[op.path, { content: String(op.content), executable: true }]] : [],
      ),
    );
    const ops = plan(
      state({
        hasCommits: false,
        existing: new Set(first.flatMap((op) => ("path" in op ? [op.path] : []))),
        scripts,
      }),
      answers,
    );
    expect(ops.some((op) => op.kind === "create" || op.kind === "update")).toBe(false);
    expect(ops.find((op) => op.kind === "git-commit")).toMatchObject({
      paths: [...scripts.keys()],
    });
  });

  it("keeps an empty repo on a protected branch it is already on", () => {
    const ops = plan(state({ hasCommits: false, headBranch: "master" }), answers);
    expect(ops.some((op) => op.kind === "git-branch")).toBe(false);
    expect(ops.find((op) => op.kind === "git-commit")).toMatchObject({ branch: "master" });
  });

  it("starts a new repo on the first protected branch and commits before creating the GitHub repo", () => {
    const ops = plan(state({ isGitRepo: false, hasCommits: false, headBranch: undefined }), {
      ...answers,
      protected: ["trunk"],
      github: true,
    });
    expect(ops[0]).toEqual({ kind: "git-init", owner: "human", branch: "trunk" });
    expect(ops.slice(-2).map((op) => op.kind)).toEqual(["git-commit", "github-repo"]);
    expect(ops.at(-1)).toMatchObject({ push: true });
  });

  it("fills the docs before the init commit in an empty repo, so the agent needs no branch", () => {
    const ops = plan(state({ hasCommits: false, headBranch: "main" }), {
      ...answers,
      fill: "claude",
      github: true,
    });
    expect(ops.slice(-3).map((op) => op.kind)).toEqual(["fill", "git-commit", "github-repo"]);
  });

  it("fills last and never commits or pushes in a repo with history", () => {
    const ops = plan(state(), { ...answers, fill: "codex", github: true });
    expect(ops.find((op) => op.kind === "fill")).toEqual({
      kind: "fill",
      owner: "human",
      agent: "codex",
      interactive: false,
    });
    expect(ops.some((op) => op.kind === "git-commit")).toBe(false);
    expect(ops.at(-1)).toMatchObject({ kind: "github-repo", push: false });
  });

  it("passes context to the agent in either kind of run, and blank context not at all", () => {
    for (const interactive of [true, false]) {
      const fillOf = (context: string) =>
        plan(state(), { ...answers, fill: "claude", context }, { interactive }).find(
          (op) => op.kind === "fill",
        );
      expect(fillOf(" Only finance uses it. ")).toMatchObject({
        interactive,
        context: "Only finance uses it.",
      });
      expect(fillOf("  \n")).not.toHaveProperty("context");
    }
  });

  it("plans the same operations for both modes, so only how the agent runs can differ", () => {
    for (const repo of [
      state(),
      state({ hasCommits: false, headBranch: "main" }),
      state({ isGitRepo: false }),
    ]) {
      const planned = (interactive: boolean) =>
        plan(repo, { ...answers, fill: "claude", github: true }, { interactive }).map((op) =>
          op.kind === "fill" ? { ...op, interactive: undefined } : op,
        );
      expect(planned(true)).toEqual(planned(false));
    }
  });

  it("names the staged files a run would change, and no others", () => {
    const hook = ".githooks/pre-push";
    const conflicts = (staged: string[], overrides: Partial<RepoState> = {}) =>
      planFor(
        state({ stagedPaths: new Set(staged), ...overrides }),
        { ...answers, fill: "claude" },
        { interactive: true, templates },
      ).stagedConflicts;
    expect(conflicts(["src/a.ts", "docs/mine.md"])).toEqual([]);
    expect(conflicts(["AGENTS.md"], { existing: new Set(["AGENTS.md"]) })).toEqual([]);
    expect(conflicts(["AGENTS.md", hook, "src/a.ts"], { existing: new Set([hook]) })).toEqual([
      "AGENTS.md",
      hook,
    ]);
    expect(conflicts(["docs", ".claude/skills/fill-docs/SKILL.md"])).toEqual([
      "docs",
      ".claude/skills/fill-docs/SKILL.md",
    ]);

    const content = planFor(state(), answers, { interactive: false, templates }).ops.flatMap((op) =>
      op.kind === "create" && op.path === hook ? [op.content as string] : [],
    )[0]!;
    const upToDate = {
      hasCommits: false,
      headBranch: "main",
      existing: new Set([hook]),
      scripts: new Map([[hook, { content, executable: true }]]),
    };
    expect(conflicts([hook], upToDate)).toEqual([]);
    expect(conflicts([hook], { ...upToDate, unstagedScripts: new Set([hook]) })).toEqual([hook]);
  });

  it("keeps the hooks LF with a .gitattributes in the hooks folder, written once", () => {
    const path = ".githooks/.gitattributes";
    expect(byPath(plan(state(), answers)).get(path)).toMatchObject({
      kind: "create",
      content: expect.stringContaining("* text eol=lf"),
    });
    expect(byPath(plan(state({ existing: new Set([path]) }), answers)).get(path)).toEqual({
      kind: "skip",
      owner: "human",
      path,
      reason: "exists",
    });
  });

  it("writes the fill-docs skill with the project name, and points AGENTS.md and Claude Code at it", () => {
    const files = byPath(plan(state(), answers));
    const skill = files.get(".agents/skills/fill-docs/SKILL.md");
    expect(skill?.kind === "create" && skill.content).toContain("who uses demo, what for");
    expect(files.get(".claude/skills/fill-docs")).toMatchObject({
      kind: "link",
      target: "../../.agents/skills/fill-docs",
    });
    expect(files.get("AGENTS.md")).toMatchObject({
      content: expect.stringContaining("follow the `fill-docs` skill"),
    });
  });

  it("adds the References section to a new AGENTS.md only when references are configured", () => {
    const refs: Reference[] = [{ name: "toolkit", path: "~/src/toolkit", about: "Shared helpers" }];
    const withRefs = byPath(
      plan(state(), answers, { interactive: true, config: { references: refs } }),
    ).get("AGENTS.md");
    expect(withRefs).toMatchObject({ content: expect.stringContaining("## References") });
    expect(withRefs?.kind === "create" && withRefs.content).toContain(
      "- `toolkit` — Shared helpers",
    );
    const without = byPath(plan(state(), answers)).get("AGENTS.md");
    expect(without?.kind === "create" && without.content).not.toContain("## References");
    expect(without?.kind === "create" && without.content).not.toMatch(/\n{3,}/);
  });
});

const configFile = "/repo/.init-bruv.yaml";

describe("config", () => {
  it("reads every key and leaves the merged shape intact", () => {
    const parsed = parseConfig(
      [
        "protected: [main, release]",
        "github: true",
        "fill: claude",
        "name: demo",
        "description: A demo project",
        "references:",
        "  - name: toolkit",
        "    path: ~/src/toolkit",
        "    about: Shared helpers",
        "  - name: ink",
        "    git: https://github.com/vadimdemedes/ink.git",
        "    ref: v6.0.0",
        "",
      ].join("\n"),
      configFile,
    );
    expect(parsed.errors).toEqual([]);
    expect(parsed.layer).toEqual({
      protected: ["main", "release"],
      github: true,
      fill: "claude",
      name: "demo",
      description: "A demo project",
      references: [
        { name: "toolkit", path: "~/src/toolkit", about: "Shared helpers" },
        { name: "ink", git: "https://github.com/vadimdemedes/ink.git", ref: "v6.0.0" },
      ],
    });
  });

  it("fails an unknown key with file, key and expected type", () => {
    const { errors } = parseConfig("protcted: [main]\n", configFile);
    expect(errors).toHaveLength(1);
    expect(errors[0]).toMatchObject({ file: configFile, key: "protcted", reason: "unknown key" });
    expect(errors[0]!.expected).toContain("protected");
    expect(formatConfigError(errors[0]!)).toContain(`${configFile}: protcted: expected one of:`);
  });

  it("fails wrong types with the key and expected type", () => {
    const { errors } = parseConfig(
      [
        "protected: main",
        "github: 'yes'",
        "fill: cursor",
        "name: 3",
        "references: toolkit",
        "",
      ].join("\n"),
      configFile,
    );
    expect(errors.map((e) => [e.key, e.expected])).toEqual([
      ["protected", "a list of branch names"],
      ["github", "a boolean"],
      ["fill", `one of: ${AGENTS.join(", ")}`],
      ["name", "a string"],
      ["references", "a list of reference objects"],
    ]);
  });

  it("fails a reference with no name, both sources, an unknown key or an unsafe name", () => {
    const { errors } = parseConfig(
      [
        "references:",
        "  - path: /a",
        "  - name: both",
        "    path: /a",
        "    git: https://example.com/a.git",
        "  - name: typo",
        "    path: /a",
        "    branch: main",
        "  - name: ../escape",
        "    git: https://example.com/a.git",
        "",
      ].join("\n"),
      configFile,
    );
    expect(errors.map((e) => e.key)).toEqual([
      "references[0].name",
      "references[1]",
      "references[2].branch",
      "references[3].name",
    ]);
  });

  it("fails a reference name used twice in one file, naming it", () => {
    const { errors } = parseConfig(
      [
        "references:",
        "  - name: toolkit",
        "    path: /a",
        "  - name: notes",
        "    path: /b",
        "  - name: toolkit",
        "    git: https://example.com/c.git",
        "",
      ].join("\n"),
      configFile,
    );
    expect(errors.map(formatConfigError)).toEqual([
      `${configFile}: references[2].name: expected a name no other reference in the file has (toolkit is already the name of references[0])`,
    ]);
  });

  it("fails with the line of a YAML syntax error", () => {
    const { errors } = parseConfig("protected: [main\ngithub: true\n", configFile);
    expect(errors).toHaveLength(1);
    expect(errors[0]!.expected).toBe("valid YAML");
    expect(formatConfigError(errors[0]!)).toMatch(/: expected valid YAML \(line \d+:/);
  });

  it("treats an empty file as no settings", () => {
    expect(parseConfig("# nothing here\n", configFile)).toEqual({ layer: {}, errors: [] });
  });

  it("takes scalars from later layers and merges references by name", () => {
    const { config, errors } = loadConfig([
      {
        file: "/home/me/.config/init-bruv/config.yaml",
        text: [
          "protected: [main]",
          "github: false",
          "fill: codex",
          "references:",
          "  - name: toolkit",
          "    path: ~/src/toolkit",
          "    about: user copy",
          "  - name: notes",
          "    path: ~/notes",
          "",
        ].join("\n"),
      },
      {
        file: configFile,
        text: [
          "protected: [trunk]",
          "fill: claude",
          "references:",
          "  - name: toolkit",
          "    git: https://example.com/toolkit.git",
          "    ref: v2",
          "    about: project copy",
          "  - name: extra",
          "    path: ./extra",
          "",
        ].join("\n"),
      },
    ]);
    expect(errors).toEqual([]);
    expect(config.protected).toEqual(["trunk"]);
    expect(config.github).toBe(false);
    expect(config.fill).toBe("claude");
    expect(config.references).toEqual([
      { name: "toolkit", git: "https://example.com/toolkit.git", ref: "v2", about: "project copy" },
      { name: "notes", path: "~/notes" },
      { name: "extra", path: "./extra" },
    ]);
  });

  it("reports errors from every file and keeps the valid layers", () => {
    const { config, errors } = loadConfig([
      { file: "user.yaml", text: "github: true\n" },
      { file: configFile, text: "unknown: true\nprotected: []\n" },
    ]);
    expect(errors.map((e) => e.file)).toEqual([configFile, configFile]);
    expect(config.github).toBe(true);
  });

  it("has no references when nothing configures any", () => {
    expect(mergeConfigs([]).references).toEqual([]);
  });
});

const refConfig: { references: Reference[] } = {
  references: [
    {
      name: "ink",
      git: "https://github.com/vadimdemedes/ink.git",
      ref: "v6.0.0",
      about: "TUI | rendering",
    },
    { name: "toolkit", path: "~/src/toolkit", about: "Shared helpers" },
  ],
};

describe("references", () => {
  it("plans clones for missing refs, fetch for clones of the same source and copy for loose folders", () => {
    const [url, path] = ["https://github.com/vadimdemedes/ink.git", "/home/me/src/toolkit"];
    const ink = { name: "ink", source: url, url, ref: "v6.0.0" };
    const toolkit = { name: "toolkit", source: "~/src/toolkit", url: path };
    const planned = (inkState: object, toolkitState: object) => {
      const st: RefsState = {
        ink: { exists: true, isGit: true, sourceIsGit: false, url, ...inkState },
        toolkit: { exists: true, isGit: true, sourceIsGit: true, url: path, ...toolkitState },
      };
      const ops = planRefs(refConfig, st);
      return { ops, lines: planRefLines(ops) };
    };
    const none = { exists: false, isGit: false };
    expect(planned(none, none)).toEqual({
      ops: [
        { kind: "clone-remote", ...ink },
        { kind: "clone-local", ...toolkit },
      ],
      lines: [
        `add      external  ink: ${url} @ v6.0.0`,
        "add      external  toolkit: ~/src/toolkit",
      ],
    });
    expect(
      planned({ origin: "git@github.com:vadimdemedes/ink" }, { isGit: false, sourceIsGit: false })
        .ops,
    ).toEqual([
      { kind: "fetch", ...ink },
      { kind: "copy", ...toolkit },
    ]);
    expect(
      planned({ origin: "https://github.com/me/ink.git" }, { origin: "/home/me/old" }),
    ).toEqual({
      ops: [
        { kind: "clone-remote", ...ink, replaces: "https://github.com/me/ink.git" },
        { kind: "clone-local", ...toolkit, replaces: "/home/me/old" },
      ],
      lines: [
        `replace  external  ink: ${url} @ v6.0.0 (was https://github.com/me/ink.git)`,
        "replace  external  toolkit: ~/src/toolkit (was /home/me/old)",
      ],
    });
  });

  it.each([
    ["https://github.com/o/r.git", "git@github.com:o/r", true],
    ["https://github.com/o/r/", "ssh://git@github.com:22/o/r.git/", true],
    ["https://token@GitHub.com:443/o/r", "https://github.com/o/r", true], // secrets-ok: placeholder login
    ["file:///src/lib/", "/src/lib", true],
    ["https://github.com/o/r", "https://github.com/o/r2", false],
    ["https://github.com/o/r", "https://gitlab.com/o/r", false],
    ["https://git.dev:8443/o/r", "https://git.dev/o/r", false],
    ["http://git.dev/o/r", "https://git.dev/o/r", false],
    ["ann@box:lib", "bob@box:lib", false],
    ["box:/lib", "box:lib", false],
    ["/src/lib", "/src/lib.git", false],
    ["/src/lib", "https://src/lib", false],
  ])("compares sources %s and %s", (a, b, same) => {
    expect([sameSource(a, b), sameSource(b, a)]).toEqual([same, same]);
  });

  it("writes the README table and the AGENTS.md section", () => {
    const readme = refsReadme(refConfig.references);
    expect(readme).toContain(
      "| `ink` | `https://github.com/vadimdemedes/ink.git` | v6.0.0 | TUI \\| rendering |",
    );
    expect(readme).toContain("| `toolkit` | `~/src/toolkit` |  | Shared helpers |");
    expect(referencesSection([])).toBe("");
    const section = referencesSection(refConfig.references);
    expect(section).toContain("Never edit anything inside it");
    expect(section).toContain("init-bruv refs");
    expect(section).toContain("- `toolkit` — Shared helpers");
  });
});
