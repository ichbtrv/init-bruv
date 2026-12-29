import { existsSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { apply } from "../src/application/setup/apply.ts";
import { readSetup, runSetup } from "../src/application/setup/lifecycle.ts";
import {
  listSkills,
  loadSkill,
  planAdd,
  previewSkill,
  removeSkill,
  skillNotes,
} from "../src/application/skills/skills.ts";
import { parseConfig } from "../src/domain/config/config.ts";
import { parseSkillRequest } from "../src/domain/planning/skills.ts";
import { run, tempDir, tempRepo } from "./helpers.ts";

afterEach(() => void vi.unstubAllEnvs());

const write = (root: string, path: string, content = "x\n", mode = 0o644) => {
  mkdirSync(join(root, path, ".."), { recursive: true });
  writeFileSync(join(root, path), content, { mode });
};
const commit = (repo: string) => {
  run(repo, "git", ["add", "-A", "-f"]);
  expect(run(repo, "git", ["commit", "-qm", "x"]).status).toBe(0);
};

describe("loading a skill", () => {
  it("reads the skill's folder at the given ref of a git repo", () => {
    const source = tempRepo();
    write(source, "README.md");
    write(source, "skills/mine/SKILL.md", "old\n");
    write(source, "skills/mine/scripts/go.sh", "#!/bin/sh\n", 0o755);
    commit(source);
    run(source, "git", ["tag", "v1"]);
    write(source, "skills/mine/SKILL.md", "new\n");
    commit(source);
    const skill = loadSkill(tempRepo(), {
      name: "mine",
      git: source,
      ref: "v1",
      dir: "skills/mine",
    });
    expect(skill).toMatchObject({
      source: expect.stringContaining("(commit "),
      files: [
        { path: "SKILL.md", executable: false },
        { path: "scripts/go.sh", executable: true },
      ],
    });
    expect("files" in skill && String(skill.files[0]?.content)).toBe("old\n");
  });

  it("installs only the skill's own files, from a folder of a repo, a whole repo or a local checkout", () => {
    const [source, whole] = [tempRepo(), tempRepo()];
    write(source, "README.md");
    write(source, "skills/other/SKILL.md");
    for (const [repo, dir] of [
      [source, "skills/mine/"],
      [whole, ""],
    ] as const) {
      for (const path of ["SKILL.md", ".DS_Store", "scripts/go.sh"]) write(repo, `${dir}${path}`);
      commit(repo);
    }
    for (const skill of [
      { name: "mine", git: source, dir: "skills/mine" },
      { name: "mine", git: whole },
      { name: "mine", path: whole },
    ]) {
      const project = tempRepo();
      const planned = planAdd(project, skill);
      if ("problem" in planned) throw new Error(planned.problem);
      apply(project, planned.ops);
      expect(run(project, "git", ["ls-files", "--others"]).out).toBe(
        ".agents/skills/mine/SKILL.md\n.agents/skills/mine/scripts/go.sh\n.claude/skills/mine\n",
      );
    }
  });

  it("refuses a source that could bring in files from outside the skill", () => {
    const root = tempRepo();
    const secret = tempDir();
    write(secret, "SKILL.md", "secret\n");
    const folder = tempDir();
    write(folder, "SKILL.md");
    symlinkSync(join(secret, "SKILL.md"), join(folder, "notes.md"));
    expect(loadSkill(root, { name: "mine", path: folder })).toMatchObject({
      problem: expect.stringContaining("symlink"),
    });

    const repo = tempRepo();
    symlinkSync(secret, join(repo, "out"));
    commit(repo);
    expect(loadSkill(root, { name: "mine", git: repo, dir: "out" })).toMatchObject({
      problem: expect.stringContaining("outside the repository"),
    });
    expect(loadSkill(root, { name: "mine", path: tempDir() })).toMatchObject({
      problem: expect.stringContaining("SKILL.md"),
    });
  });

  it("rejects names, refs and folders that git or the file system would read as something else", () => {
    for (const skill of [
      { name: "../x", path: "/x" },
      { name: "pr-shepherd", path: "/x" },
      { name: "x", git: "g", ref: "--upload-pack=x" },
      { name: "x", git: "g", dir: "a/../../b" },
      { name: "x" },
    ]) {
      expect(
        parseConfig(JSON.stringify({ skills: [skill] }), "").errors,
        JSON.stringify(skill),
      ).toHaveLength(1);
    }
    expect(
      parseSkillRequest({ source: "git@github.com:me/release-notes.git", ref: "", dir: "" }),
    ).toEqual({ skill: { name: "release-notes", git: "git@github.com:me/release-notes.git" } });
    expect(parseSkillRequest({ source: "~/skills/mine/", ref: "", dir: "" })).toEqual({
      skill: { name: "mine", path: "~/skills/mine/" },
    });
  });
});

it("previews a skill from the folder the command runs in, and writes it only when added without a dry run", () => {
  const repo = tempRepo();
  const cwd = tempDir();
  write(cwd, "mine/SKILL.md");
  const file = join(repo, ".agents/skills/mine/SKILL.md");
  const preview = (dryRun: boolean) => {
    const found = previewSkill(repo, { source: "./mine", ref: "", dir: "" }, { cwd, dryRun });
    if ("problem" in found) throw new Error(found.problem);
    return found;
  };
  expect(preview(true).add()).toContain("nothing was written");
  const { lines, add } = preview(false);
  expect(lines.join("\n")).toContain(".agents/skills/mine/SKILL.md");
  expect(existsSync(file)).toBe(false);
  expect(add()).toContain("read it before you commit it");
  expect(existsSync(file)).toBe(true);
});

it("clones with the login in a skill's URL, but never shows it or writes it into the project", async () => {
  const [repo, source] = [tempRepo(), tempRepo()];
  write(source, "SKILL.md");
  commit(source);
  const host = "https://me:fake-password@example.invalid";
  const url = `${host}/mine.git`;
  vi.stubEnv("GIT_CONFIG_COUNT", "1");
  vi.stubEnv("GIT_CONFIG_KEY_0", `url.${source}.insteadOf`);
  vi.stubEnv("GIT_CONFIG_VALUE_0", url);
  write(
    repo,
    ".init-bruv.yaml",
    JSON.stringify({
      skills: [
        { name: "mine", git: url },
        { name: "no-folder", git: url, dir: "gone" },
        { name: "not-a-path", path: url },
      ],
    }),
  );

  const shown: string[] = listSkills(repo).map((row) => row.source);
  const add = (source: string, dir = "") => {
    const found = previewSkill(repo, { source, ref: "", dir }, { cwd: repo, dryRun: true });
    shown.push(...("problem" in found ? [found.problem] : found.lines));
  };
  for (const name of ["mine", "not-a-path", host]) add(name);
  add(url, "gone");
  const removed = removeSkill(repo, url, { dryRun: true });
  shown.push("problem" in removed ? removed.problem : removed.text);
  const setup = readSetup(repo, {}, { interactive: false });
  if ("problem" in setup) throw new Error(setup.problem);
  const print = (text: string) => void shown.push(text);
  await runSetup({
    ...setup,
    interactive: false,
    dryRun: false,
    runAgent: () => ({ kind: "finished" }),
    output: { log: print, error: print },
  });

  expect(shown.join("\n")).toMatch(/from\s+https:\/\/example\.invalid\/mine\.git\s+\(commit \w+\)/);
  expect(shown.join("\n")).toContain("there is no folder gone in https://example.invalid/mine.git");
  expect(shown.filter((text) => text.includes("fake"))).toEqual([]);
  expect(readFileSync(join(repo, ".agents/skills/mine/SKILL.md"), "utf8")).toBe("x\n");
  expect(run(repo, "grep", ["-rl", "fake-password", "."]).out).toBe("./.init-bruv.yaml\n");
});

describe("removing a skill", () => {
  it("removes a skill only when git has all of it", () => {
    const repo = tempRepo();
    const folder = join(tempDir(), "mine");
    write(folder, "SKILL.md");
    const planned = planAdd(repo, { name: "mine", path: folder });
    if ("problem" in planned) throw new Error(planned.problem);
    apply(repo, planned.ops, () => 0);
    const file = join(repo, ".agents/skills/mine/SKILL.md");
    const remove = () => removeSkill(repo, "mine", { dryRun: false });
    const uncommitted = { problem: expect.stringContaining("aren't committed") };
    expect(remove()).toEqual(uncommitted);
    commit(repo);
    write(repo, ".gitignore", "*.log\n");
    write(repo, ".agents/skills/mine/notes.log");
    expect(remove()).toEqual(uncommitted);
    commit(repo);
    writeFileSync(file, "edited\n");
    expect(remove()).toEqual(uncommitted);
    expect(readFileSync(file, "utf8")).toBe("edited\n");
    commit(repo);
    expect(removeSkill(repo, "../..", { dryRun: false })).toEqual({
      problem: expect.stringContaining("isn't a skill"),
    });
    expect(remove()).toEqual({ text: expect.stringContaining("Removed mine.") });
    expect(existsSync(join(repo, ".agents/skills/mine"))).toBe(false);
    expect(skillNotes(repo, ["test-audit"])).toEqual([
      expect.stringContaining("skills add test-audit"),
    ]);
    symlinkSync("../../.agents/skills/mine", join(repo, ".claude/skills/mine"));
    expect(skillNotes(repo)).toEqual([expect.stringContaining("isn't there")]);
  });
});
