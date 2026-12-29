import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { apply } from "../src/application/setup/apply.ts";
import { plan } from "../src/domain/planning/plan.ts";
import { DOCS_CHECKS, type DocsCheck } from "../src/domain/rules/rules.ts";
import { readRepoState } from "../src/infrastructure/filesystem/repo-state.ts";
import { templates } from "../src/infrastructure/filesystem/templates.ts";
import { run, tempRepo } from "./helpers.ts";

// Each test makes several commits, and every commit starts Node.
vi.setConfig({ testTimeout: 20_000 });

const git = (repo: string, ...args: string[]) => run(repo, "git", args);
const all = (repo: string, env: Record<string, string> = {}) =>
  run(repo, "sh", [".githooks/run-checks", "--all"], { GITHUB_BASE_REF: "", ...env });

function write(repo: string, files: Record<string, string>) {
  for (const [path, content] of Object.entries(files)) {
    mkdirSync(dirname(join(repo, path)), { recursive: true });
    writeFileSync(join(repo, path), content);
  }
  git(repo, "add", "-A");
}

function commit(repo: string, files: Record<string, string>, ...messages: string[]) {
  write(repo, files);
  return git(repo, "commit", "-q", ...messages.flatMap((m) => ["-m", m]));
}

/** A repo on a branch, whose first commit holds what init wrote and `files`. */
function setup(docsChecks: readonly DocsCheck[], files: Record<string, string> = {}) {
  const repo = tempRepo();
  const answers = {
    name: "demo",
    description: "",
    protected: ["main"],
    docsChecks: [...docsChecks],
    docsMaxBytes: 2000,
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

/** Each failure as `<file> <issue>`. */
const findings = (out: string) =>
  [...out.matchAll(/^  (.+)\n    → (.*)$/gm)].map(([, file, issue]) => `${file} ${issue}`);
const page = (body: string) => `---\ndescription: A page.\n---\n\n${body}\n`;

describe("docs checks", () => {
  it("passes on what init writes, with every check on", () => {
    const { status, out } = all(setup(DOCS_CHECKS));
    expect(status).toBe(0);
    expect(out.trim().split("\n")).toEqual([
      expect.stringMatching(/^\[check-docs\] ok — \d+ docs validated\.$/),
      expect.stringMatching(/^\[check-doc-size\] ok — \d+ pages checked/),
      "[check-doc-samples] ok — 0 imports in code samples resolve.",
      "[check-docs-budget] skipped: no base branch to compare with.",
    ]);
  });

  it("blocks a commit only for the problems it adds", () => {
    const repo = setup(["frontmatter", "size", "links"], {
      "docs/old.md": `[gone](./gone.md)\n${"x".repeat(2000)}\n`,
    });
    expect(
      commit(
        repo,
        { "docs/old.md": `[gone](./gone.md)\n${"x".repeat(2100)}\n` },
        "docs: grow a page with old problems",
      ).status,
    ).toBe(0);

    const added = commit(
      repo,
      { "docs/new.md": `[nope](./nope.md)\n${"x".repeat(2000)}\n` },
      "docs: add a page",
    );
    expect(added.status).not.toBe(0);
    expect(findings(added.out)).toEqual([
      expect.stringContaining("docs/new.md no description"),
      expect.stringContaining("docs/new.md broken link → `./nope.md`"),
      expect.stringContaining("docs/new.md over 2000 bytes"),
    ]);

    expect(
      commit(repo, { "docs/new.md": page("[old](./old.md)") }, "docs: add a page").status,
    ).toBe(0);
    git(repo, "rm", "-q", "docs/old.md");
    expect(findings(git(repo, "commit", "-q", "-m", "docs: drop a page").out)).toEqual([
      expect.stringContaining("docs/new.md broken link → `./old.md`"),
    ]);
  });

  it("reads what is staged, not the working copy", () => {
    const repo = setup(["frontmatter"]);
    write(repo, { "docs/new.md": "no frontmatter\n" });
    writeFileSync(join(repo, "docs/new.md"), page("fixed, but not staged"));
    expect(git(repo, "commit", "-q", "-m", "docs: add a page").out).toContain(
      "docs/new.md\n    → no description",
    );
  });

  it("reads descriptions and related docs in any YAML style", () => {
    const repo = setup(["frontmatter", "links", "orphans"], {
      "docs/folded.md":
        "---\ndescription: >-\n  Two\n  lines.\nrelated:\n  - docs/inline.md\n  - 'docs/gone.md'\n---\n",
      "docs/inline.md":
        '---\nrelated: [docs/folded.md, "docs/empty.md"]\ndescription: "Quoted: yes" # note\n---\n',
      "docs/empty.md": '---\ndescription: ""\n---\n[self](./empty.md)\n',
      "docs/alone.md": page("[self](./alone.md)"),
    });
    expect(findings(all(repo).out)).toEqual([
      expect.stringContaining("docs/empty.md no description"),
      expect.stringContaining("docs/folded.md broken link → `/docs/gone.md`"),
      expect.stringContaining("docs/alone.md no other doc links to it"),
    ]);
  });

  it("follows links as Markdown reads them", () => {
    const repo = setup(["links", "orphans"], {
      "src/app/(auth)/page.tsx": "",
      "docs/a.md": page(
        "[page](../src/app/(auth)/page.tsx) [gone](../src/app/(gone)/page.tsx)\n\n1. Step\n\n   ```md\n   [x](./example.md)\n   ```\n\n   [after](./after.md)",
      ),
      "docs/b.md": page(
        '[A][a], [dead][g], [Short] and [note][^1]\n\n[a]: ./a.md\n[g]: <./dead.md> "Title"\n[short]: ./short.md\n[unused]: ./unused.md\n[^1]: footnote',
      ),
      "docs/unused.md": page("[b](./b.md)"),
    });
    expect(findings(all(repo).out)).toEqual([
      expect.stringContaining("docs/a.md broken link → `../src/app/(gone)/page.tsx`"),
      expect.stringContaining("docs/a.md broken link → `./after.md`"),
      expect.stringContaining("docs/b.md broken link → `./dead.md`"),
      expect.stringContaining("docs/b.md broken link → `./short.md`"),
      expect.stringContaining("docs/unused.md no other doc links to it"),
    ]);
  });

  it("finds samples that import what the package doesn't export", () => {
    const sample = [
      "```ts",
      'import create, { type Options, open as o, gone } from "lib";',
      'import { helper, missing } from "lib/sub/tool";',
      'import x from "lib/internal";',
      '// import { commented } from "lib";',
      'import { anything } from "other";',
      "```",
      'Not a sample: import { prose } from "lib".',
    ].join("\n");
    const repo = setup(["samples"], {
      "package.json": JSON.stringify({
        name: "lib",
        exports: {
          ".": { types: "./dist/index.d.ts", import: "./dist/index.js" },
          "./sub/*": "./dist/*.js",
        },
      }),
      "dist/index.d.ts": 'export default function create(): void;\nexport * from "./more.js";\n',
      "dist/more.d.ts":
        "interface Options {}\ndeclare function open(): void;\nexport { type Options, open };\n",
      "dist/tool.js": "export const helper = 1;\n",
      "docs/use.md": sample,
    });
    expect(findings(all(repo).out)).toEqual([
      "docs/use.md `lib` does not export `gone`",
      "docs/use.md `lib/sub/tool` does not export `missing`",
      "docs/use.md imports `lib/internal`, which package.json doesn't export",
    ]);
  });

  it("sees exports next to strings that hold comment markers", () => {
    const repo = setup(["samples"], {
      "package.json": '{ "name": "lib", "exports": "./src/index.ts" }',
      "src/index.ts": [
        'export const files = "src/*", url = "https://x.dev";',
        "export const glob = `${url}/*`, slashes = /[/*]/;",
        "export function run() {}",
        "/** Stops. export const commented = 1; */",
        "export function stop() {}",
        'export * from "./more.ts";',
      ].join("\n"),
      "src/more.ts": "export const more = 1;\n",
      "docs/use.md":
        '```ts\nconst all = "src/*";\nimport { files, url, glob, slashes, run, stop, more, commented, missing } from "lib"; /* x */\n```\n',
    });
    expect(findings(all(repo).out)).toEqual([
      "docs/use.md `lib` does not export `commented`",
      "docs/use.md `lib` does not export `missing`",
    ]);
  });

  it("keeps fixes from growing the docs, at commit and in CI", () => {
    const repo = setup(["budget"], { "docs/a.md": "one\ntwo\n" });
    const grow = { "docs/a.md": "one\ntwo\nthree\n" };
    expect(commit(repo, grow, "fix(a): correct it").out).toContain(
      "a 'fix' commit grows the docs by 1 line:\n      +1 docs/a.md",
    );
    expect(all(repo, { CHECK_BASE: "main" }).status).toBe(0);
    expect(git(repo, "commit", "-q", "--no-verify", "-m", "fix(a): correct it").status).toBe(0);
    expect(all(repo, { CHECK_BASE: "main" })).toMatchObject({
      status: 1,
      out: expect.stringContaining("a 'fix' commit grows the docs by 1 line"),
    });
    expect(all(repo, { CHECK_BASE: "origin/none" })).toMatchObject({
      status: 1,
      out: expect.stringContaining("fetch-depth: 0"),
    });

    git(repo, "reset", "-q", "--hard", "main");
    expect(commit(repo, grow, "fix(a): correct it", "Docs-Skip: a new trap").status).toBe(0);
    expect(all(repo, { CHECK_BASE: "main" }).status).toBe(0);
    expect(commit(repo, { "docs/a.md": "1\n2\n3\n" }, "fix(a): reword it").status).toBe(0);
    expect(commit(repo, { "docs/a.md": "1\n2\n3\n4\n" }, "feat(a): extend it").status).toBe(0);
  });
});
