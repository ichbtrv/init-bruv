import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { parse } from "yaml";
import { GITHUB_FILE_PATHS, ISSUE_TEMPLATE_LABELS } from "../src/domain/planning/github-files.ts";
import { checkCommitHeader } from "../src/domain/rules/rules.ts";

describe("checkCommitHeader", () => {
  it.each([
    "feat: add doctor",
    "fix(init): skip existing AGENTS.md instead of overwriting",
    "refactor!: drop node 20",
    "chore(deps)!: bump ink",
    "revert: feat: add doctor",
    "Merge branch 'feat/x'",
    'Revert "feat: add doctor"',
    "fixup! feat: add doctor",
    "squash! feat: add doctor",
    `docs: ${"x".repeat(72)}`,
  ])("accepts %s", (header) => {
    expect(checkCommitHeader(header)).toEqual({ ok: true });
  });

  it.each([
    "add doctor",
    "feature: add doctor",
    "feat:add doctor",
    "feat: ",
    "feat(): add doctor",
    "Feat: add doctor",
    "feat(a)(b): add doctor",
    "WIP",
  ])("rejects the format of %s", (header) => {
    expect(checkCommitHeader(header)).toEqual({ ok: false, reason: "format" });
  });

  it("rejects a subject over 72 characters", () => {
    expect(checkCommitHeader(`docs(x): ${"x".repeat(73)}`)).toEqual({
      ok: false,
      reason: "length",
    });
  });
});

describe("GitHub templates", () => {
  const root = new URL("../", import.meta.url).pathname;

  it("uses the labels that init or the labels workflow creates", () => {
    const workflow = readFileSync(join(root, ".github/workflows/labels.yml"), "utf8");
    const created = (
      JSON.parse(workflow.match(/LABELS: '(.*)'/)?.[1] ?? "[]") as { name: string }[]
    ).map((l) => l.name);
    const used = GITHUB_FILE_PATHS["issue-templates"].flatMap(
      (file) => (parse(readFileSync(join(root, file), "utf8"))?.labels ?? []) as string[],
    );
    expect(ISSUE_TEMPLATE_LABELS.map(({ name }) => name).sort()).toEqual(used.sort());
    expect(created).toEqual(expect.arrayContaining([...used, "needs more info"]));
  });
});
