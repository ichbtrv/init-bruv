import {
  chmodSync,
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { delimiter, join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { countTodos, doctor } from "../src/application/doctor/doctor.ts";
import { applyRefs, referenceNotes } from "../src/application/references/references.ts";
import { apply } from "../src/application/setup/apply.ts";
import { plan } from "../src/domain/planning/plan.ts";
import { planRefLines, planRefs } from "../src/domain/references/references.ts";
import { HOOKS_VERSION } from "../src/domain/rules/rules.ts";
import { readRepoState } from "../src/infrastructure/filesystem/repo-state.ts";
import { templates } from "../src/infrastructure/filesystem/templates.ts";
import { readRefsState } from "../src/infrastructure/git/references.ts";
import { relativeLinks } from "../templates/hooks/check-docs.mjs";
import { run, tempDir, tempRepo } from "./helpers.ts";

// Each doctor run starts git several times, which nears vitest's 5s default on a busy machine.
vi.setConfig({ testTimeout: 20_000 });

const answers = {
  name: "demo",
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
  github: false,
  fill: undefined,
};

function setup(repo = tempRepo()) {
  apply(repo, plan(readRepoState(repo), answers, { interactive: false, templates }).ops, () => 0);
  return repo;
}
const failed = (repo: string) => doctor(repo).checks.filter((c) => !c.ok);

describe("doctor", () => {
  it("passes right after init and counts the TODOs", () => {
    const repo = setup();
    const report = doctor(repo);
    expect(report.checks.filter((c) => !c.ok)).toEqual([]);
    expect(report.todos).toBeGreaterThan(0);
  });

  it("flags a fresh clone with hooks off, and gives the fix", () => {
    const repo = setup();
    run(repo, "git", ["config", "--unset", "core.hooksPath"]);
    expect(failed(repo)).toMatchObject([{ fix: "git config core.hooksPath .githooks" }]);
  });

  it("accepts a foreign hooksPath that calls our hooks, and flags one that doesn't", () => {
    const repo = setup();
    run(repo, "git", ["config", "core.hooksPath", ".husky"]);
    expect(failed(repo)).toHaveLength(1);
    run(repo, "mkdir", [".husky"]);
    writeFileSync(join(repo, ".husky/pre-commit"), ".githooks/pre-commit || exit 1\n", {
      mode: 0o755,
    });
    writeFileSync(join(repo, ".husky/commit-msg"), '.githooks/commit-msg "$1" || exit 1\n', {
      mode: 0o755,
    });
    writeFileSync(join(repo, ".husky/pre-push"), '# .githooks/pre-push "$@" || exit 1\n', {
      mode: 0o755,
    });
    expect(failed(repo)[0]?.label).toMatch(/don't call \.githooks\/pre-push$/);
    writeFileSync(join(repo, ".husky/pre-push"), '.githooks/pre-push "$@" || exit 1\n');
    expect(failed(repo)).toEqual([]);
    chmodSync(join(repo, ".husky/pre-push"), 0o644);
    expect(failed(repo)).toHaveLength(1);
    chmodSync(join(repo, ".husky/pre-push"), 0o755);

    vi.stubEnv("HOME", repo);
    for (const path of [join(repo, ".husky"), "~/.husky", join(repo, ".githooks")]) {
      run(repo, "git", ["config", "core.hooksPath", path]);
      expect(failed(repo), path).toEqual([]);
    }
    expect(
      plan(readRepoState(repo), answers, { interactive: false, templates }).ops.filter(
        (op) => op.kind === "warn",
      ),
    ).toEqual([]);
    vi.unstubAllEnvs();
  });

  it("flags a CI workflow that runs a script the project no longer has", () => {
    const repo = setup();
    run(repo, "mkdir", ["-p", ".github/workflows"]);
    writeFileSync(join(repo, "package.json"), '{ "scripts": { "test": "vitest" } }');
    const workflow = (...runs: string[]) =>
      writeFileSync(
        join(repo, ".github/workflows/ci.yml"),
        JSON.stringify({ jobs: { test: { steps: runs.map((run) => ({ run })) } } }),
      );
    workflow(
      "pnpm run test",
      "pnpm install",
      "cd web && npm run build",
      "npm run -w web build",
      "npm run build --if-present",
      "echo 'run npm run build' # && npm run lint",
    );
    expect(failed(repo)).toEqual([]);
    workflow("npm run test", "npm run lint -- --quiet");
    expect(failed(repo)[0]?.details).toEqual([".github/workflows/ci.yml runs 'lint'"]);
    writeFileSync(join(repo, "package.json"), '{ "scripts": {} }');
    workflow("npm ci && CI=1 npm test");
    expect(failed(repo)).toMatchObject([
      { fix: expect.any(String), details: [".github/workflows/ci.yml runs 'test'"] },
    ]);
    const checkout = { uses: "actions/checkout@v4", with: { repository: "someone/else" } };
    writeFileSync(
      join(repo, ".github/workflows/ci.yml"),
      JSON.stringify({ jobs: { test: { steps: [checkout, { run: "npm test" }] } } }),
    );
    expect(failed(repo)).toEqual([]);
  });

  it("notes checks that never run because no workflow runs them", () => {
    const repo = tempRepo();
    const init = (ci: boolean, pushChecks = false) =>
      apply(
        repo,
        plan(
          readRepoState(repo),
          { ...answers, docsChecks: ["orphans"], pushChecks, ci },
          { interactive: false, templates },
        ).ops,
        () => 0,
      );
    const notes = () => doctor(repo).notes.filter((note) => note.includes("workflow"));
    init(false);
    expect(notes()).toEqual([expect.stringContaining("only run in CI: orphans.")]);
    init(false, true);
    expect(notes()).toEqual([]);
    init(false);
    expect(notes()).toHaveLength(1);
    init(true);
    expect(notes()).toEqual([]);
  });

  it("notes a PR title workflow whose rule differs from the hook's", () => {
    const repo = tempRepo();
    apply(
      repo,
      plan(
        readRepoState(repo),
        { ...answers, githubFiles: ["pr-title"] },
        { interactive: false, templates },
      ).ops,
      () => 0,
    );
    const notes = () => doctor(repo).notes.filter((note) => note.includes("pr-title.yml"));
    expect(notes()).toEqual([]);
    const file = join(repo, ".github/workflows/pr-title.yml");
    writeFileSync(file, readFileSync(file, "utf8").replace("(feat|", "("));
    expect(notes()).toHaveLength(1);
  });

  it("flags missing and outdated hooks", () => {
    const repo = setup();
    unlinkSync(join(repo, ".githooks/pre-push"));
    writeFileSync(
      join(repo, ".githooks/commit-msg"),
      `#!/bin/sh\n# managed by init-bruv v${HOOKS_VERSION - 1} — do not edit\n`,
      { mode: 0o755 },
    );
    expect(failed(repo)[0]?.details).toEqual([
      `.githooks/commit-msg is v${HOOKS_VERSION - 1}; the latest is v${HOOKS_VERSION}`,
      ".githooks/pre-push is missing",
    ]);
  });

  it("accepts a developer's own pre-commit only when it runs the checks", () => {
    const repo = setup();
    const hook = join(repo, ".githooks/pre-commit");
    writeFileSync(hook, "#!/bin/sh\nnpm test\n");
    expect(failed(repo)[0]?.details).toEqual([".githooks/pre-commit isn't managed by init-bruv"]);
    writeFileSync(hook, "#!/bin/sh\nsh .githooks/run-checks || exit 1\nnpm test\n");
    expect(failed(repo)).toEqual([]);
  });

  it("flags docs checks in the project config that the hooks don't run yet, and notes what they find", () => {
    const repo = setup();
    writeFileSync(join(repo, ".init-bruv.yaml"), "docsChecks: [frontmatter]\n");
    expect(failed(repo)[0]?.details).toEqual([
      "docsChecks in the project config is frontmatter, but the hooks run none",
    ]);
    apply(
      repo,
      plan(
        readRepoState(repo),
        { ...answers, docsChecks: ["frontmatter"] },
        { interactive: false, templates },
      ).ops,
      () => 0,
    );
    writeFileSync(join(repo, "docs/old.md"), "# Old\n");
    expect(failed(repo)).toEqual([]);
    expect(doctor(repo).notes).toEqual([expect.stringContaining("docs/old.md: no description")]);
    unlinkSync(join(repo, ".githooks/check-docs.mjs"));
    expect(failed(repo)[0]?.details).toEqual([".githooks/check-docs.mjs is missing"]);
  });

  it("flags push checks in the project config that the hooks don't run yet", () => {
    const repo = setup();
    const init = (ciCommands: string[]) =>
      apply(
        repo,
        plan(
          readRepoState(repo),
          { ...answers, pushChecks: true, ciCommands },
          { interactive: false, templates },
        ).ops,
      );
    writeFileSync(
      join(repo, ".init-bruv.yaml"),
      "pushChecks: true\nciCommands: [make a, make b]\n",
    );
    expect(failed(repo)[0]?.details).toEqual([
      "pushChecks in the project config is true, but in the hooks it is false",
    ]);
    init(["make b"]);
    expect(failed(repo)[0]?.details).toEqual([
      "ciCommands in the project config is make a, make b, but before a push the hooks run make b",
    ]);
    init(["make a", "make b"]);
    expect(failed(repo)).toEqual([]);
  });

  it("flags architecture rules that can't work, only when they are on", () => {
    const repo = setup();
    writeFileSync(join(repo, "docs/architecture-rules"), "no-import src/* test/* why\nno-path x\n");
    expect(failed(repo)).toEqual([]);
    apply(
      repo,
      plan(
        readRepoState(repo),
        { ...answers, architectureChecks: true },
        { interactive: false, templates },
      ).ops,
      () => 0,
    );
    expect(failed(repo)).toMatchObject([
      {
        details: [
          expect.stringContaining("architecture-rules:2"),
          "docs/architecture-rules:1 'src/*' matches no file",
        ],
      },
    ]);
  });

  it("flags a regression that no longer matches the code, only when they are on", () => {
    const repo = setup();
    const on = { ...answers, regressionTests: true };
    apply(repo, plan(readRepoState(repo), on, { interactive: false, templates }).ops, () => 0);
    expect(failed(repo)).toEqual([]);
    const bug = {
      invariant: "x",
      file: "AGENTS.md",
      find: "not in there",
      replace: "",
      test: "README.md",
      filter: "x",
    };
    writeFileSync(join(repo, "regressions/moved.json"), JSON.stringify(bug));
    expect(failed(repo)).toMatchObject([
      {
        details: [
          expect.stringContaining(
            'regressions/moved.json: "find" must occur exactly once in AGENTS.md but occurs 0 times',
          ),
        ],
      },
    ]);
  });

  it("notes a tracked secret without failing or printing it", () => {
    const repo = setup();
    const key = `AKIA${"A".repeat(16)}`;
    writeFileSync(join(repo, "old.txt"), `x\n${key}\n`);
    run(repo, "git", ["add", "old.txt"]);
    const report = doctor(repo);
    expect(report.notes).toContain("Possible secret in old.txt:2: AWS access key");
    expect(JSON.stringify(report)).not.toContain(key);
    expect(failed(repo)).toEqual([]);
  });

  it("flags broken relative links but not code, anchors or URLs", () => {
    const repo = setup();
    writeFileSync(
      join(repo, "docs/internals/04_x.md"),
      "[ok](./00_glossary.md) [gone](./nope.md#x) [web](https://x.dev) [a](#top) `[c](./code.md)`\n```md\n[f](./fenced.md)\n```\n",
    );
    expect(failed(repo)).toMatchObject([{ details: ["docs/internals/04_x.md → ./nope.md"] }]);
  });

  it("flags docs-map rules that point at nothing", () => {
    const repo = setup();
    writeFileSync(join(repo, "docs/docs-map"), "src/* docs/internals/09_none.md\n");
    expect(failed(repo)[0]?.details).toEqual([
      "docs/docs-map:1 points at docs/internals/09_none.md, which doesn't exist",
      "docs/docs-map:1 glob 'src/*' matches no file",
    ]);
  });

  it("flags a root GLOSSARY.md", () => {
    const repo = setup();
    writeFileSync(join(repo, "GLOSSARY.md"), "# Glossary\n");
    expect(failed(repo)).toMatchObject([{ label: "Root GLOSSARY.md exists" }]);
  });

  it("reports a folder that isn't a git repo", () => {
    const dir = tempDir();
    expect(doctor(dir).checks).toMatchObject([{ ok: false, fix: "init-bruv init --git-init" }]);
    rmSync(dir, { recursive: true });
  });
});

describe("drift notes", () => {
  const manifest = (scripts: object, devDependencies: object) =>
    JSON.stringify({ scripts, devDependencies });
  const files = {
    "package.json": manifest({ lint: "eslint .", dev: "vite" }, { eslint: "9" }),
    Makefile: "seed:\n\ttouch x\n",
    ".mcp.json": '{ "mcpServers": { "issue tracker": {} } }',
    ".gitignore": "dist/\n",
    "src/old.ts": "",
    "tools/gen.mjs": "",
    "dist/cli.js": "",
  };
  const write = (repo: string, path: string, text: string) => {
    mkdirSync(join(repo, path, ".."), { recursive: true });
    writeFileSync(join(repo, path), text);
  };
  const commit = (repo: string) => {
    expect(run(repo, "git", ["add", "-Af"]).status).toBe(0);
    expect(run(repo, "git", ["commit", "-qm", "x"]).status).toBe(0);
  };
  const driftIn = (repo: string, page: string, env = process.env) =>
    doctor(repo, env).notes.filter((note) => note.startsWith(page));

  function projectBeforeAndAfter() {
    const repo = tempRepo();
    for (const [path, text] of Object.entries(files)) write(repo, path, text);
    commit(repo);
    const removeAll = () => {
      for (const path of ["src/old.ts", "tools/gen.mjs", "dist/cli.js", "Makefile"])
        unlinkSync(join(repo, path));
      write(repo, "package.json", manifest({ dev: "vite" }, {}));
      write(repo, ".mcp.json", "{}");
      commit(repo);
      setup(repo);
    };
    return { repo, removeAll };
  }

  it("notes files, scripts and commands a doc names that the project removed, and nothing before that", () => {
    const { repo, removeAll } = projectBeforeAndAfter();
    const page = "docs/guide.md";
    const text =
      "See `src/old.ts:12`. Run `npm run lint`, or `npx eslint`.\n\n```sh\n$ pnpm lint --fix\nnode ../tools/gen.mjs && make seed\n```\n";
    write(repo, page, text);
    expect(driftIn(repo, page)).toEqual([]);
    removeAll();
    write(repo, "docs/adr/0001-old.md", text);
    expect(driftIn(repo, "docs/adr")).toEqual([]);
    expect(driftIn(repo, page)).toEqual([
      `${page} names paths that were removed from the repo: src/old.ts. Update or remove each mention`,
      ...[
        ["npm run lint", "script"],
        ["npx eslint", "package"],
        ["pnpm lint --fix", "script"],
      ].map(
        ([name, kind]) =>
          `${page} names '${name}', but that ${kind} was removed from package.json. Update or remove the mention`,
      ),
    ]);
    write(repo, page, "```bash\nnode ../tools/gen.mjs && make seed\n```\n");
    expect(driftIn(repo, page)).toEqual([
      expect.stringContaining("tools/gen.mjs"),
      expect.stringContaining("'make seed', but that target was removed from Makefile"),
    ]);
  });

  it("stays silent about what the project never had, moved, or builds", () => {
    const { repo, removeAll } = projectBeforeAndAfter();
    removeAll();
    write(repo, "web/src/old.ts", "");
    write(repo, "web/package.json", manifest({ lint: "x" }, {}));
    run(repo, "git", ["add", "web"]);
    write(
      repo,
      "docs/guide.md",
      "`src/example.ts` `src/old.ts` `dist/cli.js` `npm run deploy` `npm run lint` `feature/old` `make <target>`\n\n<!-- `tools/gen.mjs` -->\n",
    );
    expect(driftIn(repo, "docs/guide.md")).toEqual([]);
  });

  it("notes a skill's tools that the project removed or that aren't on PATH, without running any", () => {
    const { repo, removeAll } = projectBeforeAndAfter();
    const page = ".claude/skills/own/SKILL.md";
    const bin = tempDir();
    const ran = join(bin, "ran");
    const env = { ...process.env, PATH: `${bin}${delimiter}${process.env.PATH}` };
    write(
      repo,
      page,
      "---\nname: own\nallowed-tools: Bash(fake-tool-a:*), mcp__issue_tracker__list\n---\n\n```sh\nfake-tool-b 'multi\nline' <a|b>\nif true; then echo; fi\nnpm run lint\n```\n",
    );
    for (const tool of ["fake-tool-a", "fake-tool-b"])
      writeFileSync(join(bin, tool), `#!/bin/sh\ntouch '${ran}'\n`, { mode: 0o755 });
    expect(driftIn(repo, page, env)).toEqual([]);
    expect(existsSync(ran)).toBe(false);
    removeAll();
    expect(driftIn(repo, page)).toEqual([
      expect.stringContaining("'npm run lint', but that script was removed from package.json"),
      expect.stringContaining(
        "'mcp__issue_tracker__', but that MCP server was removed from .mcp.json",
      ),
      expect.stringContaining("runs 'fake-tool-a', which isn't on your PATH. Install it"),
      expect.stringContaining("runs 'fake-tool-b', which isn't on your PATH. Install it"),
    ]);
  });
});

describe("reference notes", () => {
  function cloneFrom(repo: string, name: string, origin: string) {
    const clone = join(repo, ".references", name);
    mkdirSync(clone, { recursive: true });
    run(clone, "git", ["init", "-q"]);
    run(clone, "git", ["config", "remote.origin.url", origin]);
  }

  it("shows both sources of a mismatch, and no reference output shows a login", () => {
    const repo = tempRepo();
    cloneFrom(repo, "lib", "https://fake-token@127.0.0.1:1/old.git");
    cloneFrom(repo, "box", "ssh://ann:fake-password@box/lib.git");
    const lib = { name: "lib", git: "https://me:fake@token@127.0.0.1:1/new.git" };
    const box = { name: "box", git: "ssh://bob:fake-password@box/lib.git" };
    const note = (name: string, has: string, wants: string) =>
      `${name}: cloned from a different source (has ${has}, config has ${wants}); run init-bruv refs`;
    expect(referenceNotes(repo, { references: [lib, box] })).toEqual([
      note("lib", "https://127.0.0.1:1/old.git", "https://127.0.0.1:1/new.git"),
      note("box", "ssh://ann@box/lib.git", "ssh://bob@box/lib.git"),
    ]);

    const config = { references: [lib] };
    const ops = planRefs(config, readRefsState(repo, config));
    expect(planRefLines(ops)).toEqual([
      "replace  external  lib: https://127.0.0.1:1/new.git (was https://127.0.0.1:1/old.git)",
    ]);
    const [result] = applyRefs(repo, config, ops);
    expect(result).toMatchObject({
      status: "failed",
      detail: expect.stringContaining("still holds https://127.0.0.1:1/old.git"),
    });
    expect(result!.detail).not.toMatch(/fake|token/);
    expect(readFileSync(join(repo, ".references/README.md"), "utf8")).toContain(
      "| `https://127.0.0.1:1/new.git` |",
    );
  });

  it("reports a plain copy that sync would replace with a clone", () => {
    const [repo, source] = [tempRepo(), tempRepo()];
    mkdirSync(join(repo, ".references/lib"), { recursive: true });
    const config = { references: [{ name: "lib", path: source }] };
    expect(planRefs(config, readRefsState(repo, config))).toMatchObject([
      { kind: "clone-local", replaces: "a folder that is not a clone" },
    ]);
    expect(referenceNotes(repo, config)).toEqual([
      "lib: exists but is not a git clone; run init-bruv refs",
    ]);
  });
});

describe("relativeLinks", () => {
  it("strips fragments and decodes paths", () => {
    expect(relativeLinks("[a](../x%20y.md#h) [b](<./z.md>)")).toEqual(["../x y.md", "./z.md"]);
  });

  it("counts TODOs in prose, not ones quoted in code", () => {
    expect(
      countTodos(
        "TODO(maintainer): x\nWrite `TODO(maintainer): <question>`.\n```md\nTODO(maintainer)\n```\n",
      ),
    ).toBe(1);
    expect(
      countTodos("<!--\n  - Replace every TODO(maintainer).\n-->\nTODO(maintainer): y\n"),
    ).toBe(1);
  });
});
