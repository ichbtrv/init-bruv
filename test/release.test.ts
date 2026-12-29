import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { latestVersion, parseCommit, planRelease } from "../templates/.github/scripts/release.mjs";
import { run, tempRepo } from "./helpers.ts";

const commits = (...subjects: string[]) =>
  subjects.map((subject) => parseCommit({ hash: "abc1234", subject, body: "" }));
const release = (...subjects: string[]) =>
  planRelease({ tags: ["v1.2.3"], commits: commits(...subjects), bump: "auto" });

describe("release", () => {
  it.each([
    ["v1.2.4", ["fix: a", "docs: b"]],
    ["v1.3.0", ["fix: a", "feat(cli): b"]],
    ["v2.0.0", ["feat: a", "refactor(api)!: b"]],
    ["v1.2.4", ['Revert "feat: a"']],
    ["v1.2.4", ['Revert "feat(api)!: a" (#12)']],
    ["v1.2.4", ['Revert "Reapply "feat: a""']],
    ["v1.3.0", ['Reapply "feat: a"']],
    ["v2.0.0", ['Reapply "feat(api)!: a"']],
    ["v1.3.0", ['Revert "Revert "feat: a""']],
    ["v1.3.0", ['Revert "Revert "feat: a" (#12)" (#13)']],
    [undefined, ['Reapply "docs: a"', "Revert the old name"]],
    [undefined, ["docs: a", "chore: b", "not conventional"]],
    [undefined, []],
  ])("raises v1.2.3 to %s", (version, subjects) => {
    expect(release(...subjects).version).toBe(version);
  });

  it("compares versions as numbers, and ignores tags that aren't releases", () => {
    expect(latestVersion(["v1.9.0", "v1.10.0", "v1.10.0-rc.1", "v2", "nightly", ""])).toBe(
      "v1.10.0",
    );
    expect(latestVersion([""])).toBeUndefined();
  });

  it("starts at v0.1.0, and lets the developer choose the bump", () => {
    expect(planRelease({ tags: [""], commits: [], bump: "auto" }).version).toBe("v0.1.0");
    expect(planRelease({ tags: [], commits: [], bump: "major" }).version).toBe("v1.0.0");
    expect(planRelease({ tags: ["v1.2.3"], commits: commits("docs: a"), bump: "patch" })).toEqual({
      version: "v1.2.4",
      notes: "## Other Changes\n\n- a (abc1234)",
    });
  });

  it("groups the notes, lists a breaking change once, and pings nobody", () => {
    expect(release("fix: a", "chore: hidden", "feat(ui)!: drop @someone", "feat: b").notes).toBe(
      "## Breaking Changes\n\n- **ui:** drop @<!-- -->someone (abc1234)\n\n## Features\n\n- b (abc1234)\n\n## Bug Fixes\n\n- a (abc1234)",
    );
  });

  it("releases what git revert writes", () => {
    const repo = tempRepo();
    const script = join(import.meta.dirname, "../templates/.github/scripts/release.mjs");
    const git = (...args: string[]) => run(repo, "git", args);
    writeFileSync(join(repo, "a"), "a\n");
    git("add", "a");
    git("commit", "-q", "-m", "feat: start");
    git("tag", "v0.1.0");
    writeFileSync(join(repo, "a"), "b\n");
    git("commit", "-q", "-am", 'feat: broken "thing"');
    git("tag", "v0.2.0");
    git("revert", "--no-edit", "HEAD");
    expect(run(repo, process.execPath, [script, "--dry-run"]).out).toMatch(
      /^v0\.2\.1\n\n## Reverts\n\n- "feat: broken "thing"" \(\w+\)\n$/,
    );
    git("tag", "v0.2.1");
    git("revert", "--no-edit", "HEAD");
    expect(run(repo, process.execPath, [script, "--dry-run"]).out).toMatch(
      /^v0\.3\.0\n\n## Features\n\n- broken "thing" \(\w+\)\n$/,
    );
  });

  it("reads the commits since the last tag on this branch, footers included", () => {
    const repo = tempRepo();
    const script = join(import.meta.dirname, "../templates/.github/scripts/release.mjs");
    const commit = (...messages: string[]) =>
      run(repo, "git", ["commit", "-q", "--allow-empty", ...messages.flatMap((m) => ["-m", m])]);
    const dryRun = (...args: string[]) =>
      run(repo, process.execPath, [script, "--dry-run", ...args]);
    commit("feat: old");
    run(repo, "git", ["tag", "v0.9.0"]);
    expect(dryRun()).toMatchObject({
      status: 1,
      out: expect.stringContaining("no commits since v0.9.0"),
    });
    commit("fix: a bug", "More detail.\n\nIn two paragraphs.");
    expect(dryRun().out).toMatch(/^v0\.9\.1\n\n## Bug Fixes\n\n- a bug \(\w+\)\n$/);
    commit("refactor: config", "BREAKING CHANGE: the old keys are gone");
    expect(dryRun().out).toMatch(/^v1\.0\.0\n/);
    expect(dryRun("--bump", "minor").out).toMatch(/^v0\.10\.0\n/);
    expect(dryRun("--bump", "huge").status).toBe(1);
    expect(run(repo, "git", ["tag"]).out).toBe("v0.9.0\n");
  });
});
