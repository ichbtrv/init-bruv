import { mkdirSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { apply } from "../src/application/setup/apply.ts";
import { plan } from "../src/domain/planning/plan.ts";
import { readRepoState } from "../src/infrastructure/filesystem/repo-state.ts";
import { templates } from "../src/infrastructure/filesystem/templates.ts";
import { tempRepo } from "./helpers.ts";

vi.setConfig({ testTimeout: 20_000 });

describe("apply", () => {
  it("refuses to overwrite a file that appeared after planning", () => {
    const repo = tempRepo();
    const late = join(repo, "NOTES.md");
    writeFileSync(late, "mine\n");
    expect(() =>
      apply(repo, [{ kind: "create", owner: "human", path: "NOTES.md", content: "ours\n" }]),
    ).toThrow("EEXIST");
    expect(readFileSync(late, "utf8")).toBe("mine\n");
  });

  it("makes each skill readable from Claude Code's folder, also when the project links that whole folder", () => {
    for (const linked of [false, true]) {
      const repo = tempRepo();
      if (linked) {
        mkdirSync(join(repo, ".claude"));
        symlinkSync("../.agents/skills", join(repo, ".claude/skills"), "dir");
      }
      const answers = {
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
        skills: ["pr-shepherd" as const],
        github: false,
        fill: undefined,
      };
      apply(repo, plan(readRepoState(repo), answers, { interactive: false, templates }).ops);
      for (const name of ["fill-docs", "pr-shepherd"])
        expect(readFileSync(join(repo, ".claude/skills", name, "SKILL.md"), "utf8")).toContain(
          `name: ${name}`,
        );
    }
  });
});
