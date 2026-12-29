import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, expect, it, vi } from "vitest";
import { readPlanJson, type SetupFlags } from "../src/application/setup/lifecycle.ts";
import type { Ownership } from "../src/domain/rules/ownership.ts";
import { run, tempDir, tempRepo } from "./helpers.ts";

afterEach(() => void vi.unstubAllEnvs());

type PlanDocument = {
  formatVersion: number;
  operations: {
    kind: string;
    target: string;
    owner: Ownership;
    source?: string;
    sha256?: string;
  }[];
  notes: string[];
  stagedConflicts: string[];
};

function planOf(root: string, flags: SetupFlags = {}) {
  const planned = readPlanJson(root, flags);
  if ("problem" in planned) throw new Error(planned.problem);
  return { json: planned.json, plan: JSON.parse(planned.json) as PlanDocument };
}

function standIns(scripts: Record<string, string>) {
  const bin = tempDir();
  for (const [name, script] of Object.entries(scripts))
    writeFileSync(join(bin, name), `#!/bin/sh\n${script}\n`, { mode: 0o755 });
  vi.stubEnv("PATH", `${bin}:${process.env.PATH}`);
}

it("is the same for the same repo and config, wherever it is and whatever the machine has", () => {
  const project = () => {
    const repo = tempRepo();
    writeFileSync(join(repo, "package.json"), '{ "name": "demo" }');
    writeFileSync(join(repo, "README.md"), "# demo\n\nFrom the README.\n");
    writeFileSync(join(repo, "GLOSSARY.md"), "# Glossary\n");
    writeFileSync(
      join(repo, ".init-bruv.yaml"),
      "ci: true\nskills:\n  - test-audit\n  - name: mine\n    path: ./mine\n",
    );
    mkdirSync(join(repo, "mine"));
    writeFileSync(join(repo, "mine/SKILL.md"), "x\n");
    run(repo, "git", ["remote", "add", "origin", "https://github.com/demo/demo.git"]);
    return repo;
  };
  const [first, second] = [project(), project()];
  const { json, plan } = planOf(first);
  standIns({ claude: "exit 0", gh: "echo 'From GitHub.'" });
  expect(planOf(second).json).toBe(json);

  expect(plan.formatVersion).toBe(1);
  for (const operation of plan.operations)
    expect(operation).toMatchObject({
      kind: expect.any(String),
      target: expect.any(String),
      owner: expect.stringMatching(/^(human|managed|generated|external)$/),
    });
  expect(plan.operations).toContainEqual({
    kind: "skip",
    target: "README.md",
    owner: "human",
    reason: "exists",
  });
  expect(plan.operations).toContainEqual(
    expect.objectContaining({
      kind: "create",
      target: ".agents/skills/mine/SKILL.md",
      source: "./mine",
    }),
  );
  expect(plan.notes).toContainEqual(expect.stringContaining("Root GLOSSARY.md left alone"));
  expect(json).not.toContain(first);
});

it("shows staged changes that are in the way, and leaves them as they are", () => {
  const repo = tempRepo();
  writeFileSync(join(repo, "AGENTS.md"), "mine\n");
  run(repo, "git", ["add", "AGENTS.md"]);
  run(repo, "rm", ["AGENTS.md"]);
  const index = () => readFileSync(join(repo, ".git/index"));
  const before = index();
  expect(planOf(repo).plan.stagedConflicts).toEqual(["AGENTS.md"]);
  expect(index()).toEqual(before);
  expect(run(repo, "git", ["status", "--porcelain"]).out).toBe("AD AGENTS.md\n");
});

it("never shows a login, or the agent's context", () => {
  const repo = tempRepo();
  const source = tempRepo();
  writeFileSync(join(source, "SKILL.md"), "x\n");
  run(source, "git", ["add", "."]);
  run(source, "git", ["commit", "-qm", "chore: start"]);
  const url = "https://me:fake-password@example.invalid/mine.git";
  writeFileSync(join(repo, ".init-bruv.yaml"), `skills:\n  - name: mine\n    git: ${url}\n`);
  vi.stubEnv("GIT_CONFIG_COUNT", "1");
  vi.stubEnv("GIT_CONFIG_KEY_0", `url.${source}.insteadOf`);
  vi.stubEnv("GIT_CONFIG_VALUE_0", url);
  const { json, plan } = planOf(repo, {
    fill: "claude",
    context: "Only finance uses it.",
    github: true,
    description: `Replaces ${url}.`,
  });
  expect(plan.operations).toContainEqual(
    expect.objectContaining({
      target: ".agents/skills/mine/SKILL.md",
      source: expect.stringMatching(/^https:\/\/example\.invalid\/mine\.git \(commit \w+\)$/),
    }),
  );
  expect(plan.operations).toContainEqual({
    kind: "fill",
    target: "claude",
    owner: "human",
    hasContext: true,
  });
  expect(plan.operations).toContainEqual(
    expect.objectContaining({
      kind: "github-repo",
      description: "Replaces https://example.invalid/mine.git.",
    }),
  );
  expect(json).not.toMatch(/fake|finance/);
  expect(
    planOf(repo, { github: true, name: "demo", githubFiles: "issue-templates" }).plan.operations.at(
      -1,
    ),
  ).toEqual({
    kind: "github-labels",
    target: "demo",
    owner: "human",
    labels: ["bug", "enhancement", "prd"],
  });

  vi.stubEnv("GIT_CONFIG_VALUE_0", "unused");
  vi.stubEnv("GIT_ALLOW_PROTOCOL", "file");
  const failed = readPlanJson(repo, {});
  expect(failed).toEqual({
    problem: expect.stringContaining(
      "The skill mine couldn't be read from https://example.invalid/mine.git",
    ),
  });
  expect(JSON.stringify(failed)).not.toContain("fake");
});
