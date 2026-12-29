import { render } from "ink-testing-library";
import { describe, expect, it, vi } from "vitest";
import type { Setup } from "../src/application/setup/lifecycle.ts";
import type { RepoState } from "../src/domain/planning/repo-state.ts";
import type { SkillRequest } from "../src/domain/planning/skills.ts";
import { templates } from "../src/infrastructure/filesystem/templates.ts";
import { SetupScreen } from "../src/ui/SetupScreen.tsx";

const state: RepoState = {
  root: "/repo",
  isGitRepo: true,
  hooksPath: undefined,
  defaultHooks: { dir: ".git/hooks", active: [] },
  hasOrigin: false,
  hasCommits: false,
  headBranch: "main",
  headCommit: undefined,
  branches: [],
  partialCommitBlockedBy: undefined,
  existing: new Set(["AGENTS.md"]),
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
};
const defaults = {
  name: "repo",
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
  github: true,
  fill: undefined,
};
const ENTER = "\r";
const DOWN = "\x1b[B";
const UP = "\x1b[A";
const ESC = "\x1b";
const CLEAR = "\x15";
const tick = () => new Promise((r) => setImmediate(r));

async function open(overrides: Partial<Setup> = {}, dryRun = false) {
  const onDone = vi.fn();
  const onBack = vi.fn();
  const loadSkill = vi.fn((request: SkillRequest) =>
    request.source === "~/mine"
      ? { name: "mine", source: "~/mine", files: [] }
      : { problem: "no SKILL.md there" },
  );
  const setup: Setup = {
    state,
    config: { references: [] },
    answers: defaults,
    sources: {},
    agents: [],
    templates,
    ...overrides,
  };
  const { stdin, lastFrame } = render(
    <SetupScreen
      setup={setup}
      dryRun={dryRun}
      colorDepth={1}
      loadSkill={loadSkill}
      onDone={onDone}
      onBack={onBack}
    />,
  );
  await tick();
  const press = async (...keys: string[]) => {
    for (const key of keys) {
      stdin.write(key);
      await tick();
    }
  };
  return { onDone, onBack, press, frame: () => lastFrame() ?? "" };
}

describe("setup page", () => {
  it("shows every answer at once, and writes only after the review", async () => {
    const { press, frame, onDone } = await open();
    for (const label of ["Project name", "Description", "Protected branches", "GitHub repo"])
      expect(frame()).toContain(label);
    await press(
      ENTER,
      CLEAR,
      "demo",
      ENTER,
      ENTER,
      "A demo.",
      ENTER,
      ENTER,
      CLEAR,
      "main, release",
      ENTER,
      ENTER,
      DOWN,
      " ",
      DOWN,
      " ",
      ENTER,
      DOWN,
      DOWN,
      DOWN,
      DOWN,
      DOWN,
      DOWN,
      DOWN,
      ENTER,
      DOWN,
      ENTER,
    );
    expect(frame()).toContain("Press enter to do all of this.");
    expect(onDone).not.toHaveBeenCalled();
    await press(ENTER);
    expect(onDone).toHaveBeenCalledWith({
      name: "demo",
      description: "A demo.",
      protected: ["main", "release"],
      docsChecks: ["size", "links"],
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
    });
  });

  it("names a staged file it would have to change, and doesn't go on", async () => {
    const { press, frame, onDone } = await open({
      state: { ...state, stagedPaths: new Set(["CLAUDE.md"]) },
    });
    expect(frame()).toMatch(/stop +Init needs to change files that have staged changes/);
    await press(UP, ENTER);
    expect(frame()).toMatch(/^ *CLAUDE\.md *$/m);
    expect(frame()).toContain("Stopped: nothing will be written");
    await press(ENTER, "y");
    expect(onDone).not.toHaveBeenCalled();
  });

  it("names a symlink it would have to write through, and doesn't go on", async () => {
    const { press, frame, onDone } = await open({ state: { ...state, links: new Set(["docs"]) } });
    expect(frame()).toMatch(/stop +Init doesn't write through symlinks/);
    await press(UP, ENTER, ENTER, "y");
    expect(frame()).toContain("Stopped: nothing will be written");
    expect(onDone).not.toHaveBeenCalled();
  });

  it("goes back from the review to change an answer", async () => {
    const { press, frame, onDone, onBack } = await open();
    await press(UP, ENTER);
    expect(frame()).toContain("Review");
    await press(ESC);
    await vi.waitFor(() => expect(frame()).toContain("What will happen"));
    await press(UP, " ", DOWN, ENTER, ENTER);
    expect(onBack).not.toHaveBeenCalled();
    expect(onDone).toHaveBeenCalledWith({ ...defaults, github: false });
  });

  it("says why an answer isn't accepted, and keeps the old one", async () => {
    const { press, frame } = await open();
    await press(DOWN, DOWN, ENTER, CLEAR, ",", ENTER);
    expect(frame()).toContain("Enter at least one branch.");
    await press(CLEAR, "main, a..b", ENTER);
    expect(frame()).toContain('Not a branch name: "a..b".');
    await press(ESC);
    await vi.waitFor(() => expect(frame()).toContain("main, master"));
  });

  it("asks which commands CI runs only once CI is on", async () => {
    const ci = {
      ...state.ci,
      suggested: [
        { command: "make lint", source: "Makefile" },
        { command: "make test", source: "Makefile" },
      ],
    };
    const { press, frame, onDone } = await open({
      state: { ...state, ci },
      answers: { ...defaults, ciCommands: ["make lint", "make test"] },
    });
    expect(frame()).not.toContain("CI commands");
    await press(UP, UP, UP, UP, UP, UP, " ", DOWN, ENTER);
    expect(frame()).toMatch(/● make test +from Makefile/);
    await press(" ", UP, ENTER, "make e2e", ENTER, ENTER);
    await press(DOWN, DOWN, DOWN, DOWN, ENTER, ENTER);
    expect(onDone).toHaveBeenCalledWith({
      ...defaults,
      ci: true,
      ciCommands: ["make test", "make e2e"],
    });
  });

  it("asks which commands run before a push, also when the project has a workflow", async () => {
    const ciWorkflow = { path: ".github/workflows/ci.yml", text: "" };
    const { press, frame, onDone } = await open({
      state: { ...state, ciWorkflow },
      answers: { ...defaults, ciCommands: ["make test"] },
    });
    expect(frame()).not.toContain("make test");
    await press(UP, UP, UP, UP, UP, UP, " ");
    expect(frame()).toMatch(/CI commands +make test/);
    await press(DOWN, ENTER, " ", ENTER);
    await press(DOWN, DOWN, DOWN, DOWN, ENTER, ENTER);
    expect(onDone).toHaveBeenCalledWith({ ...defaults, pushChecks: true, ciCommands: [] });
  });

  it("offers no workflow among the GitHub files while CI is off, and marks the ones that add one", async () => {
    const { press, frame, onDone } = await open();
    await press(UP, UP, UP, UP, ENTER);
    expect(
      frame()
        .match(/[●○] \S+ +(workflow:)?/g)
        ?.map((row) => row.replace(/ +/g, " ")),
    ).toEqual([
      "● issue-templates ",
      "● pr-template ",
      "○ pr-title workflow:",
      "○ pr-size workflow:",
      "○ stale-issues workflow:",
    ]);
    expect(frame()).toContain("With CI on, issue-templates adds one too.");
    await press(ENTER, DOWN, DOWN, ENTER);
    expect(frame()).toContain("Review");
    expect(frame()).not.toContain(".github/workflows/");
    await press(ENTER);
    expect(onDone).toHaveBeenCalledWith({
      ...defaults,
      githubFiles: ["issue-templates", "pr-template"],
    });
  });

  it.each([
    ["CI was turned on first", {}, [" ", DOWN, DOWN, DOWN], 5],
    [
      "the project has its own CI",
      { state: { ...state, ciWorkflow: { path: ".github/workflows/ci.yml", text: "" } } },
      [DOWN, DOWN],
      5,
    ],
    [
      "a flag chose them",
      {
        answers: { ...defaults, githubFiles: ["pr-size" as const] },
        sources: { githubFiles: "a flag" as const },
      },
      [DOWN, DOWN],
      1,
    ],
  ])("opens the GitHub files list to match when %s", async (_, overrides, keys, ticked) => {
    const { press, frame } = await open(overrides);
    await press(UP, UP, UP, UP, UP, UP, ...keys, ENTER);
    expect(frame().match(/●/g)).toHaveLength(ticked);
  });

  it("offers every GitHub file but no skill when CI is on and the lists are first opened, and keeps what was chosen after that", async () => {
    const { press, frame, onDone } = await open({ answers: { ...defaults, ci: true } });
    await press(UP, UP, UP, UP, ENTER);
    expect(frame().match(/●/g)).toHaveLength(5);
    await press(" ", ENTER, UP, ENTER);
    expect(frame().match(/●/g)).toHaveLength(4);
    await press(ENTER, ENTER);
    expect(frame()).not.toContain("●");
    await press(" ", ENTER, DOWN, ENTER, ENTER);
    expect(onDone).toHaveBeenCalledWith({
      ...defaults,
      ci: true,
      skills: ["pr-description"],
      githubFiles: ["pr-template", "pr-title", "pr-size", "stale-issues"],
    });
  });

  it("adds a skill from outside, and keeps what was ticked before", async () => {
    const { press, frame, onDone } = await open();
    await press(UP, UP, UP, ENTER, " ", UP, ENTER, "~/other", ENTER);
    await vi.waitFor(() => expect(frame()).toContain("no SKILL.md there"));
    await tick();
    await press(CLEAR, "~/mine", ENTER);
    await vi.waitFor(() => expect(frame()).toMatch(/● mine +from ~\/mine/));
    await tick();
    await press(ENTER, DOWN, ENTER, ENTER);
    expect(onDone).toHaveBeenCalledWith({
      ...defaults,
      skills: ["pr-description", "mine"],
      outsideSkills: [{ name: "mine", source: "~/mine", files: [] }],
    });
  });

  it("hides the CI questions when the project has a workflow", async () => {
    const { frame } = await open({
      state: { ...state, ciWorkflow: { path: ".github/workflows/ci.yml", text: "" } },
    });
    expect(frame()).not.toContain("CI workflow");
  });

  it("says it will run git init outside a repository", async () => {
    const { frame } = await open({ state: { ...state, isGitRepo: false } });
    expect(frame()).toMatch(/git +human +init on branch main/);
  });

  it("offers every installed agent, and none", async () => {
    const { press, frame, onDone } = await open({
      agents: ["claude", "codex"],
      answers: { ...defaults, fill: "claude" },
    });
    expect(frame()).toContain("open claude to fill the TODO(maintainer) items");
    expect(frame().split("\n").length).toBeLessThanOrEqual(24);
    expect(frame()).toContain("esc back");
    await press(UP, UP, UP, " ");
    expect(frame()).toContain("open codex to fill the TODO(maintainer) items");
    await press(" ");
    expect(frame()).not.toContain("to fill the TODO(maintainer) items");
    expect(frame()).not.toContain("Agent context");
    await press(DOWN, ENTER, ENTER);
    expect(onDone).toHaveBeenCalledWith(defaults);
  });

  it("takes context for the agent, and says it will be passed on", async () => {
    const answers = { ...defaults, fill: "claude" as const };
    const { press, frame, onDone } = await open({ agents: ["claude"], answers });
    await press(UP, UP, ENTER, "Only finance uses it.", ENTER);
    expect(frame()).toContain("open claude with your context to fill");
    expect(frame().split("\n").length).toBeLessThanOrEqual(24);
    for (const text of [
      "Set up this project",
      "Project name",
      "Review and set up",
      "What will happen",
      "esc back",
    ])
      expect(frame()).toContain(text);
    await press(ENTER, ENTER);
    expect(onDone).toHaveBeenCalledWith({ ...answers, context: "Only finance uses it." });
  });

  describe("the commit option in a repo with history", () => {
    const withHistory = { ...state, hasCommits: true, branches: ["main"] };

    it("is hidden in a new repo, and off by default", async () => {
      expect((await open()).frame()).not.toContain("Commit the setup");
      const { press, frame, onDone } = await open({ state: withHistory });
      expect(frame()).toMatch(/Commit the setup +○ yes, on the new branch chore\/init-bruv   ● no/);
      await press(UP, ENTER);
      expect(frame()).not.toMatch(/commit \d+ file/);
      await press(ENTER);
      expect(onDone).toHaveBeenCalledWith(defaults);
    });

    it.each([
      ["main", "the new branch chore/init-bruv"],
      ["feat/x", "feat/x"],
    ])("commits from %s on %s, which the plan shows first", async (headBranch, target) => {
      const { press, frame, onDone } = await open({
        state: { ...withHistory, headBranch },
        agents: ["claude"],
        answers: { ...defaults, fill: "claude", ci: true },
      });
      await press(UP, UP, UP, UP, " ");
      expect(frame()).toContain(`● yes, on ${target}   ○ no`);
      expect(frame().split("\n").length).toBeLessThanOrEqual(24);
      expect(frame()).toContain("esc back");
      await press(DOWN, DOWN, DOWN, ENTER);
      for (let i = 0; i < 40 && !frame().includes("commit "); i++) await press(DOWN);
      expect(frame()).toMatch(new RegExp(`commit \\d+ file\\(s\\) on ${target}:`));
      await press(ENTER);
      expect(onDone).toHaveBeenCalledWith(
        expect.objectContaining({
          commit: { message: "chore: initialize agent docs and git rules", newBranch: true },
        }),
      );
    });

    it("says that the new branch already exists, and goes on once the option is off", async () => {
      const { press, frame, onDone } = await open({
        state: { ...withHistory, branches: ["main", "chore/init-bruv"] },
      });
      await press(UP, UP, " ", DOWN, ENTER);
      expect(frame()).toContain("The branch chore/init-bruv already exists");
      expect(frame()).toContain('turn off "Commit the setup"');
      await press(ENTER);
      expect(onDone).not.toHaveBeenCalled();
      await press("n", UP, " ", DOWN, ENTER, ENTER);
      expect(onDone).toHaveBeenCalledWith(defaults);
    });
  });

  it("asks before dropping changed answers", async () => {
    const { press, frame, onBack } = await open();
    await press(UP, UP, " ", ESC);
    await vi.waitFor(() => expect(frame()).toContain("Press esc again to leave."));
    expect(onBack).not.toHaveBeenCalled();
    await press(ESC);
    await vi.waitFor(() => expect(onBack).toHaveBeenCalledOnce());
  });
});
