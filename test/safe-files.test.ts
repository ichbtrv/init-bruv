import {
  chmodSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { syncReferences } from "../src/application/references/references.ts";
import { apply } from "../src/application/setup/apply.ts";
import { removeSkill } from "../src/application/skills/skills.ts";
import type { Operation } from "../src/domain/planning/plan.ts";
import { run, tempDir, tempRepo } from "./helpers.ts";

vi.mock("node:fs", async (load) => {
  const fs = await load<typeof import("node:fs")>();
  return { ...fs, renameSync: vi.fn(fs.renameSync), writeFileSync: vi.fn(fs.writeFileSync) };
});

const real = await vi.importActual<typeof import("node:fs")>("node:fs");

const write = (root: string, path: string, content = "mine\n") => {
  mkdirSync(dirname(join(root, path)), { recursive: true });
  writeFileSync(join(root, path), content);
};

const contents = (dir: string) =>
  readdirSync(dir, { recursive: true, encoding: "utf8", withFileTypes: true })
    .map((entry) => [
      join(entry.parentPath, entry.name),
      entry.isFile() ? readFileSync(join(entry.parentPath, entry.name), "utf8") : "",
    ])
    .sort();

const create = (path: string): Operation => ({
  kind: "create",
  owner: "human",
  path,
  content: "ours\n",
});
const update = (path: string): Operation => ({
  kind: "update",
  owner: "managed",
  path,
  content: "ours\n",
});
const link = (path: string): Operation => ({ kind: "link", owner: "human", path, target: "../x" });

it("never writes through a symlinked folder or file, or to a path outside the project", () => {
  const cases: { linked?: string; to?: string; op: Operation }[] = [
    { linked: "docs", op: create("docs/new/page.md") },
    { linked: "docs/internals", op: create("docs/internals/new.md") },
    { linked: ".agents", op: create(".agents/skills/x/SKILL.md") },
    { linked: ".githooks", op: update(".githooks/pre-commit") },
    { linked: ".githooks/pre-commit", to: "pre-commit", op: update(".githooks/pre-commit") },
    { linked: ".claude", op: link(".claude/skills/x") },
    { op: create("docs/../../escaped/new.md") },
    { op: update("../escaped/new.md") },
  ];
  for (const { linked, to = "", op } of cases) {
    const parent = tempDir();
    const [root, outside] = [join(parent, "project"), join(parent, "outside")];
    mkdirSync(root);
    write(outside, "pre-commit");
    if (linked) {
      mkdirSync(dirname(join(root, linked)), { recursive: true });
      symlinkSync(join(outside, to), join(root, linked));
    }
    const before = contents(parent);
    expect(() => apply(root, [op]), JSON.stringify(op)).toThrow(
      linked ? `${linked} is a symlink` : "leads outside the project",
    );
    expect(contents(parent)).toEqual(before);
  }
});

it("writes into a project that is itself reached through a symlink", () => {
  const [repo, alias] = [tempRepo(), join(tempDir(), "alias")];
  symlinkSync(repo, alias);
  apply(alias, [create("docs/page.md")]);
  expect(readFileSync(join(repo, "docs/page.md"), "utf8")).toBe("ours\n");
});

it("refs changes nothing when .references/ is a symlink", () => {
  const [repo, outside, source] = [tempRepo(), tempDir(), tempDir()];
  write(outside, "README.md");
  write(outside, "notes/note.txt");
  write(source, "note.txt", "ours\n");
  write(repo, ".init-bruv.yaml", `references:\n  - name: notes\n    path: ${source}\n`);
  symlinkSync(outside, join(repo, ".references"));
  const before = contents(outside);
  for (const dryRun of [true, false])
    expect(syncReferences(repo, { dryRun })).toEqual({
      lines: [expect.stringContaining(".references is a symlink")],
      status: "invalid",
    });
  expect(contents(outside)).toEqual(before);
});

it("refs replaces a reference whose .git leads to another checkout, and leaves that checkout alone", () => {
  const [repo, source, checkout] = [tempRepo(), tempRepo(), join(tempDir(), "checkout")];
  write(source, "a.txt", "one\n");
  run(source, "git", ["add", "."]);
  run(source, "git", ["commit", "-qm", "one"]);
  run(repo, "git", ["clone", "-q", source, checkout]);
  write(source, "a.txt", "two\n");
  run(source, "git", ["commit", "-qam", "two"]);
  write(repo, ".init-bruv.yaml", `references:\n  - name: lib\n    git: ${source}\n`);
  mkdirSync(join(repo, ".references/lib"), { recursive: true });
  symlinkSync(join(checkout, ".git"), join(repo, ".references/lib/.git"));
  const before = contents(checkout);
  expect(syncReferences(repo, { dryRun: false }).lines).toEqual(["updated lib"]);
  expect(contents(checkout)).toEqual(before);
  expect(readFileSync(join(repo, ".references/lib/a.txt"), "utf8")).toBe("two\n");
});

it("skills remove deletes no link through a symlinked .claude/", () => {
  const [repo, outside] = [tempRepo(), tempDir()];
  write(repo, ".agents/skills/mine/SKILL.md");
  run(repo, "git", ["add", "."]);
  run(repo, "git", ["commit", "-qm", "x"]);
  mkdirSync(join(outside, "skills"));
  symlinkSync("../../.agents/skills/mine", join(outside, "skills/mine"));
  symlinkSync(outside, join(repo, ".claude"));
  const before = contents(repo);
  expect(() => removeSkill(repo, "mine", { dryRun: false })).toThrow(".claude is a symlink");
  expect(readdirSync(join(outside, "skills"))).toEqual(["mine"]);
  expect(contents(repo)).toEqual(before);
});

describe("replacing a file", () => {
  const breakWrites = (name: string, broken: "write" | "rename") => {
    const { writeFileSync: realWrite, renameSync: realRename } = real;
    vi.mocked(writeFileSync).mockImplementation((file, content, options) => {
      if (broken !== "write" || !String(file).includes(name))
        return realWrite(file, content, options);
      realWrite(file, String(content).slice(0, 2), options);
      throw new Error("disk is full");
    });
    vi.mocked(renameSync).mockImplementation((from, to) => {
      if (broken === "rename" && String(to).endsWith(name)) throw new Error("can't rename");
      realRename(from, to);
    });
  };
  afterEach(() => {
    vi.mocked(writeFileSync).mockImplementation(real.writeFileSync);
    vi.mocked(renameSync).mockImplementation(real.renameSync);
  });

  it.each([
    ["write", "disk is full"],
    ["rename", "can't rename"],
  ] as const)(
    "keeps the old file and leaves no other behind when the %s fails",
    (broken, message) => {
      const [repo, source] = [tempRepo(), tempDir()];
      write(source, "note.txt");
      write(repo, ".init-bruv.yaml", `references:\n  - name: notes\n    path: ${source}\n`);
      write(repo, ".references/README.md");
      write(repo, ".githooks/pre-commit");
      chmodSync(join(repo, ".githooks/pre-commit"), 0o755);

      breakWrites("pre-commit", broken);
      expect(() => apply(repo, [update(".githooks/pre-commit")])).toThrow(message);
      breakWrites("README.md", broken);
      expect(() => syncReferences(repo, { dryRun: false })).toThrow(message);

      expect(readFileSync(join(repo, ".githooks/pre-commit"), "utf8")).toBe("mine\n");
      expect(statSync(join(repo, ".githooks/pre-commit")).mode & 0o777).toBe(0o755);
      expect(readdirSync(join(repo, ".githooks"))).toEqual(["pre-commit"]);
      expect(readFileSync(join(repo, ".references/README.md"), "utf8")).toBe("mine\n");
      expect(readdirSync(join(repo, ".references")).sort()).toEqual([
        ".gitignore",
        ".ignore",
        "README.md",
        "notes",
      ]);
    },
  );

  it("writes all of the new hook and makes it executable", () => {
    const repo = tempRepo();
    write(repo, ".githooks/pre-commit");
    apply(repo, [update(".githooks/pre-commit")]);
    expect(readFileSync(join(repo, ".githooks/pre-commit"), "utf8")).toBe("ours\n");
    expect(statSync(join(repo, ".githooks/pre-commit")).mode & 0o777).toBe(0o755);
    expect(readdirSync(join(repo, ".githooks"))).toEqual(["pre-commit"]);
  });
});
