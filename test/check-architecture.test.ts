import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { apply } from "../src/application/setup/apply.ts";
import { plan } from "../src/domain/planning/plan.ts";
import { readRepoState } from "../src/infrastructure/filesystem/repo-state.ts";
import { templates } from "../src/infrastructure/filesystem/templates.ts";
import { importsOf } from "../templates/hooks/check-imports.mjs";
import { run, tempRepo } from "./helpers.ts";

// Each test makes several commits, and every commit starts Node.
vi.setConfig({ testTimeout: 20_000 });

const RULES = "docs/architecture-rules";
const BASELINE = "docs/architecture-baseline";
const git = (repo: string, ...args: string[]) => run(repo, "git", args);
const all = (repo: string) => run(repo, "sh", [".githooks/run-checks", "--all"]);
const update = (repo: string) =>
  run(repo, process.execPath, [".githooks/check-architecture.mjs", "--update-baseline"]);
/** Each failure as `<file> <issue>`. */
const findings = (out: string) =>
  [...out.matchAll(/^  (\S+)\n    → (.*)$/gm)].map(([, file, issue]) => `${file} ${issue}`);

function write(repo: string, files: Record<string, string>) {
  for (const [path, content] of Object.entries(files)) {
    mkdirSync(dirname(join(repo, path)), { recursive: true });
    writeFileSync(join(repo, path), content);
  }
  git(repo, "add", "-A");
}

function commit(repo: string, files: Record<string, string>, message = "feat: change it") {
  write(repo, files);
  return git(repo, "commit", "-q", "-m", message);
}

/** A repo on a branch, whose first commit holds what init wrote and `files`. */
function setup(files: Record<string, string> = {}) {
  const repo = tempRepo();
  const answers = {
    name: "demo",
    description: "",
    protected: ["main"],
    docsChecks: [],
    docsMaxBytes: 20_000,
    architectureChecks: true,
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
  write(repo, files);
  apply(
    repo,
    plan(readRepoState(repo), answers, { interactive: false, templates }).ops.filter(
      (op) => op.kind !== "git-commit",
    ),
    () => 0,
  );
  git(repo, "add", "-A");
  git(repo, "commit", "-q", "--no-verify", "-m", "chore: start");
  git(repo, "switch", "-q", "-c", "feat/x");
  return repo;
}

describe("check-architecture", () => {
  it("passes on what init writes, and keeps out a root glossary", () => {
    const repo = setup();
    expect(all(repo)).toEqual({
      status: 0,
      out: expect.stringMatching(/^\[check-architecture\] ok — \d+ files follow 1 rule\.\n$/),
    });
    const r = commit(repo, { "GLOSSARY.md": "# Terms\n" });
    expect(r.status).not.toBe(0);
    expect(findings(r.out)).toEqual([
      expect.stringContaining(
        "GLOSSARY.md must not exist: the only glossary is docs/internals/00_glossary.md",
      ),
    ]);
  });

  it("blocks an import that breaks a rule, with the line and the reason", () => {
    const repo = setup({
      [RULES]:
        "no-import src/shared/* src/ui/* shared code works without the UI\nno-import src/*,!*.test.ts *.test.ts test code never ships\n",
      "src/ui/view.tsx": "export const view = 1;\n",
    });
    const r = commit(repo, { "src/shared/a.ts": '// a\nimport { view } from "../ui/view.js";\n' });
    expect(r.status).not.toBe(0);
    expect(findings(r.out)).toContain(
      `src/shared/a.ts:2 imports src/ui/view.tsx: shared code works without the UI (${RULES}:1)`,
    );
    const ok = {
      "src/shared/a.ts": "",
      "src/a.test.ts": "",
      "src/b.test.ts": 'import "./a.test.ts";\n',
      "src/ui/other.ts": 'import "./view";\n',
    };
    expect(commit(repo, ok)).toMatchObject({ status: 0 });
  });

  it("follows aliases, workspaces and package names", () => {
    const repo = setup({
      [RULES]: "no-import app/* ui/*,packages/ui/*,react,node:fs no\n",
      "tsconfig.json":
        '{\n  // the paths live in a referenced config\n  "references": [{ "path": "./tsconfig.app.json" }],\n}\n',
      "tsconfig.app.json": '{ "compilerOptions": { "paths": { "@/*": ["./*"] } } }',
      "package.json": '{ "name": "root", "imports": { "#ui": "./ui/button.ts" } }',
      "packages/ui/package.json": '{ "name": "@me/ui" }',
      "ui/button.ts": "",
      "app/a.ts": [
        'import "@/ui/button";',
        'import "#ui";',
        'import "@me/ui";',
        'import "react/jsx-runtime";',
        'import "fs";',
        'import "redux";',
      ].join("\n"),
    });
    expect(findings(all(repo).out).map((line) => line.split(": ")[0])).toEqual([
      "app/a.ts:1 imports ui/button.ts",
      "app/a.ts:2 imports ui/button.ts",
      "app/a.ts:3 imports packages/ui/index",
      "app/a.ts:4 imports react/jsx-runtime",
      "app/a.ts:5 imports node:fs",
    ]);
  });

  it.each<[string, Record<string, string>]>([
    [
      "paths in the base, baseUrl in the project",
      {
        "tsconfig.base.json":
          '{ "compilerOptions": { "baseUrl": ".", "paths": { "~ui/*": ["src/ui/*"] } } }',
        "tsconfig.json":
          '{ "extends": "./tsconfig.base.json", "compilerOptions": { "baseUrl": "." } }',
      },
    ],
    [
      "baseUrl in the base, paths in the project",
      {
        "tsconfig.base.json": '{ "compilerOptions": { "baseUrl": "./src" } }',
        "tsconfig.json":
          '{ "extends": "./tsconfig.base", "compilerOptions": { "paths": { "~ui/*": ["ui/*"] } } }',
      },
    ],
    [
      "one in each entry of an extends array, where the last one wins",
      {
        "config/root.json": '{ "compilerOptions": { "baseUrl": "../src" } }',
        "config/old.json":
          '{ "extends": "./root.json", "compilerOptions": { "paths": { "~ui/*": ["old/*"] } } }',
        "config/new.json":
          '{ "extends": "./root.json", "compilerOptions": { "paths": { "~ui/*": ["ui/*"] } } }',
        "tsconfig.json": '{ "extends": ["./config/old.json", "./config/new.json"] }',
      },
    ],
    [
      "paths without baseUrl, relative to the config that defines them",
      {
        "config/base.json": '{ "compilerOptions": { "paths": { "~ui/*": ["../src/ui/*"] } } }',
        "tsconfig.json": '{ "extends": "./config/base.json" }',
      },
    ],
  ])("inherits aliases as TypeScript does: %s", (_, configs) => {
    const repo = setup({
      [RULES]: "no-import src/shared/* src/ui/* no\n",
      "src/ui/b.ts": "",
      "src/shared/a.ts": 'import "~ui/b";\n',
      ...configs,
    });
    expect(findings(all(repo).out)).toEqual([
      `src/shared/a.ts:1 imports src/ui/b.ts: no (${RULES}:1)`,
    ]);
  });

  it("checks the whole project when a rule changes", () => {
    const repo = setup({ "src/old/a.ts": "" });
    const r = commit(repo, { [RULES]: "no-path src/old it moved to src/new\n" });
    expect(findings(r.out)).toEqual([
      `src/old/a.ts must not exist: it moved to src/new (${RULES}:1)`,
    ]);
  });

  it("rejects a rule without a reason", () => {
    expect(commit(setup(), { [RULES]: "no-path src/old\nnoimport a b c\n" }).out).toMatch(
      /architecture-rules:1: expected 'no-path <path> <reason>'\n.*:2: unknown rule 'noimport'/,
    );
  });

  it("lets old code keep its known breaks, but only ever fewer", () => {
    const repo = setup({ "src/a.ts": 'import "x";\nimport "x/y";\n', "src/b.ts": "" });
    write(repo, { [RULES]: "no-import src/* x we are dropping x\n" });
    expect(update(repo).status).toBe(0);
    expect(readFileSync(join(repo, BASELINE), "utf8")).toContain(
      "\n2 no-import src/* x src/a.ts\n",
    );
    expect(commit(repo, {})).toMatchObject({ status: 0 });

    expect(findings(commit(repo, { "src/b.ts": 'import "x";\n' }).out)).toEqual([
      `src/b.ts:1 imports x: we are dropping x (${RULES}:1)`,
    ]);
    expect(update(repo)).toMatchObject({ status: 1, out: expect.stringContaining("up from 2") });
    write(repo, { "src/b.ts": "" });

    expect(commit(repo, { "src/a.ts": 'import "x";\n' }).out).toContain(
      "breaks 'no-import src/* x' 1 time, fewer than its baseline (2)",
    );
    expect(update(repo).status).toBe(0);
    expect(commit(repo, {})).toMatchObject({ status: 0 });
    expect(all(repo).status).toBe(0);

    git(repo, "rm", "-q", "src/a.ts");
    expect(git(repo, "commit", "-q", "-m", "feat: drop a").status).not.toBe(0);
  });
});

describe("importsOf", () => {
  it("finds real imports only", () => {
    const source = [
      'import a, { b } from "a";',
      "import {\n  type C,\n} from 'c';",
      'export * from "d"; import "e";',
      'const f = await import("f"), g = require("g");',
      '// import "no"',
      '/* import "no" */ const url = "https://x"; const s = "import \\"no\\"";',
      'const t = `import "no" ${require("h")} ${{ a: `import "no"` }.a} import "no"`;',
      `const re = /["'\`]/; const half = 1 / 2; import "i";`,
      'obj.require("no"); reimport("no");',
      "const el = <p>don't</p>;",
      'import "j";',
    ].join("\n");
    const found = importsOf(source);
    expect(found.map(({ path }) => path)).toEqual(["a", "c", "d", "e", "f", "g", "h", "i", "j"]);
    expect(found.at(-1)?.line).toBe(source.split("\n").length);
    expect(found[1]?.line).toBe(4);
  });
});
