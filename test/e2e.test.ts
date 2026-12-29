import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { join, relative } from "node:path";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { parseConfig } from "../src/domain/config/config.ts";
import { followChainingHelp, run, suggestedCommands, tempDir, tempRepo } from "./helpers.ts";

const cliPath = join(import.meta.dirname, "../dist/cli.js");
const cli = (cwd: string, ...args: string[]) => run(cwd, process.execPath, [cliPath, ...args]);

// Each test starts the CLI several times, which nears vitest's 5s default on a CI runner.
vi.setConfig({ testTimeout: 20_000 });

beforeAll(() => {
  execFileSync("pnpm", ["run", "build"], { cwd: join(import.meta.dirname, ".."), stdio: "ignore" });
});

function snapshot(root: string) {
  const out: Record<string, string> = {};
  const walk = (dir: string) => {
    for (const name of readdirSync(dir)) {
      if (name === ".git") continue;
      const full = join(dir, name);
      if (statSync(full).isDirectory()) walk(full);
      else out[relative(root, full)] = readFileSync(full, "utf8");
    }
  };
  walk(root);
  return out;
}

describe("init-bruv", () => {
  it("init --yes, then doctor passes; a second run changes no human-owned file", () => {
    const repo = tempRepo();
    writeFileSync(join(repo, "package.json"), '{"name":"demo"}\n');
    writeFileSync(join(repo, "AGENTS.md"), "# Mine\n");

    const first = cli(repo, "init", "--yes", "--name", "foo");
    expect(first.status).toBe(0);
    expect(first.out).toContain("skip   human     AGENTS.md (exists)");
    expect(readFileSync(join(repo, "AGENTS.md"), "utf8")).toBe("# Mine\n");

    const doc = cli(repo, "doctor");
    expect(doc.out).not.toContain("✗");
    expect(doc.status).toBe(0);

    writeFileSync(join(repo, "docs/PROJECT.md"), "# Edited by a human\n");
    const before = snapshot(repo);
    const second = cli(repo, "init", "--yes", "--name", "other", "--protected", "main,release");
    expect(second.status).toBe(0);
    const after = snapshot(repo);
    const changed = Object.keys(after).filter((p) => after[p] !== before[p]);
    expect(changed.sort()).toEqual([".githooks/commit-msg", ".githooks/pre-push"]);
    expect(after[".githooks/commit-msg"]).toContain('PROTECTED="main release"');
  });

  it("keeps the protected branches from the existing hooks on re-run", () => {
    const repo = tempRepo();
    cli(repo, "--yes", "--protected", "trunk");
    cli(repo, "--yes");
    expect(readFileSync(join(repo, ".githooks/pre-push"), "utf8")).toContain('PROTECTED="trunk"');
  });

  it("stops on a mistyped flag instead of writing files", () => {
    const repo = tempRepo();
    const r = cli(repo, "--yes", "--dryrun");
    expect(r.status).toBe(2);
    expect(r.out).toContain("--dryrun");
    expect(Object.keys(snapshot(repo))).toEqual([]);
  });

  it("names a mistyped command instead of only printing help", () => {
    expect(cli(tempDir(), "nonsense")).toMatchObject({
      status: 2,
      out: expect.stringContaining("Unknown command: nonsense"),
    });
  });

  it("config set, unset and list work without a terminal", () => {
    const repo = tempRepo();
    const env = { XDG_CONFIG_HOME: tempDir() };
    const config = (...args: string[]) =>
      run(repo, process.execPath, [cliPath, "config", ...args], env);
    expect(config("set", "protected", "main, dev").status).toBe(0);
    expect(config("set", "github", "no", "--project").status).toBe(0);
    expect(readFileSync(join(repo, ".init-bruv.yaml"), "utf8")).toBe("github: false\n");
    expect(config().out).toContain(
      "protected: main, dev (user)\ngithub: no (project)\nfill: not set",
    );
    expect(config("set", "fill", "gemini")).toMatchObject({
      status: 1,
      out: "fill takes one of: claude, codex\n",
    });
    expect(config("set", "references", "x").status).toBe(1);
    expect(config("set", "github", "yes", "--dry-run").out).toContain("was not changed");
    expect(config("unset", "github", "--project").status).toBe(0);
    expect(config().out).toContain("github: not set");
    writeFileSync(
      join(repo, ".init-bruv.yaml"),
      "references:\n  - name: ink\n    git: https://me:fake@x.dev/ink.git\n    ref: v1\n",
    );
    expect(config().out).toContain("reference ink: https://x.dev/ink.git @ v1\n");
  });

  it("adds a skill from config to the first commit, and adds, lists and removes skills by command", () => {
    const home = tempDir();
    const folder = join(home, "mine");
    mkdirSync(join(folder, "dist"), { recursive: true });
    writeFileSync(join(folder, "SKILL.md"), "---\nname: mine\n---\n");
    writeFileSync(join(folder, "dist/run.js"), "");
    mkdirSync(join(home, "init-bruv"));
    writeFileSync(
      join(home, "init-bruv/config.yaml"),
      `skills:\n  - name: mine\n    path: ${folder}\n`,
    );
    const repo = tempRepo();
    const inRepo = (...args: string[]) =>
      run(repo, process.execPath, [cliPath, ...args], { XDG_CONFIG_HOME: home });
    expect(inRepo("--yes")).toMatchObject({
      status: 0,
      out: expect.stringMatching(
        new RegExp(`\\.agents/skills/mine/SKILL\\.md \\(from\\s+${folder}\\)`),
      ),
    });
    expect(run(repo, "git", ["ls-files"]).out).toContain(".agents/skills/mine/dist/run.js");
    expect(run(repo, "git", ["status", "--porcelain"]).out).toBe("");

    expect(inRepo("skills", "add", "test-audit", "--dry-run").out).toContain("nothing was written");
    expect(inRepo("skills").out).toContain("available   test-audit (built in)");
    expect(inRepo("skills", "add", "test-audit").status).toBe(0);
    expect(inRepo("skills").out).toContain("in project  test-audit (built in)");
    expect(inRepo("skills", "add", folder).out).toContain("already has this skill");
    expect(inRepo("skills", "add", join(home, "nope"))).toMatchObject({
      status: 1,
      out: expect.stringContaining("is not a folder"),
    });
    expect(inRepo("skills", "remove", "test-audit")).toMatchObject({
      status: 1,
      out: expect.stringContaining("aren't committed"),
    });
    expect(inRepo("skills", "remove", "mine").status).toBe(0);
    expect(existsSync(join(repo, ".agents/skills/mine"))).toBe(false);
    expect(inRepo("doctor").status).toBe(0);
  });

  it("--dry-run writes nothing", () => {
    const repo = tempRepo();
    const r = cli(repo, "init", "--yes", "--dry-run");
    expect(r.out).toContain("create human     AGENTS.md");
    expect(Object.keys(snapshot(repo))).toEqual([]);
    expect(run(repo, "git", ["config", "core.hooksPath"]).out).toBe("");
  });

  it("--json prints only the plan, writes nothing, and is what --yes then does", () => {
    const repo = tempRepo();
    const json = (...args: string[]) =>
      spawnSync(process.execPath, [cliPath, ...args], {
        cwd: repo,
        env: process.env,
        encoding: "utf8",
      });
    const planned = json("--json");
    expect(planned).toMatchObject({ status: 0, stderr: "" });
    expect(snapshot(repo)).toEqual({});
    expect(run(repo, "git", ["config", "core.hooksPath"]).out).toBe("");
    const { operations } = JSON.parse(planned.stdout) as {
      operations: { kind: string; target: string; sha256?: string; paths?: string[] }[];
    };

    expect(cli(repo, "--yes").status).toBe(0);
    const files = operations.filter(({ sha256 }) => sha256 !== undefined);
    expect(
      files.map(({ target }) =>
        createHash("sha256")
          .update(readFileSync(join(repo, target)))
          .digest("hex"),
      ),
    ).toEqual(files.map(({ sha256 }) => sha256));
    const committed = run(repo, "git", ["ls-tree", "-r", "--name-only", "HEAD"])
      .out.trim()
      .split("\n");
    expect(operations.find(({ kind }) => kind === "git-commit")?.paths?.sort()).toEqual(
      committed.sort(),
    );

    expect(json("--json", "--skills", "nope")).toMatchObject({
      status: 1,
      stdout: "",
      stderr: expect.stringContaining("--skills"),
    });
    expect(json("doctor", "--json")).toMatchObject({
      status: 2,
      stdout: "",
      stderr: expect.stringContaining("--json only goes with init"),
    });
  });

  it("refuses to run outside a git repo unless --git-init is passed", () => {
    const dir = tempDir();
    const r = cli(dir, "--yes");
    expect(r.status).toBe(1);
    expect(r.out).toContain("--git-init");
    const doc = cli(dir, "doctor");
    expect(doc.status).toBe(1);
    expect(doc.out).not.toContain("TODO(maintainer)");
    expect(cli(dir, "--yes", "--git-init").status).toBe(0);
    expect(run(dir, "git", ["branch", "--show-current"]).out.trim()).toBe("main");
    expect(cli(dir, "doctor").status).toBe(0);
  });

  it("doctor exits 1 when a check fails", () => {
    const repo = tempRepo();
    expect(cli(repo, "doctor").status).toBe(1);
  });

  it("makes the init commit the only commit, on main, even when HEAD started on another branch", () => {
    const repo = tempDir();
    run(repo, "git", ["init", "-q", "-b", "chore/init-bruv"]);
    writeFileSync(join(repo, "notes.txt"), "mine\n");
    run(repo, "git", ["add", "notes.txt"]);
    writeFileSync(join(repo, ".env"), "TOKEN=secret\n");
    mkdirSync(join(repo, "node_modules"));
    writeFileSync(join(repo, "node_modules/x.js"), "");

    const r = cli(repo, "--yes");
    expect(r.status).toBe(0);
    expect(r.out).toContain("Committed them as the first commit on main");
    const git = (...args: string[]) => run(repo, "git", args).out.trim();
    expect(git("branch", "--show-current")).toBe("main");
    expect(git("branch", "--format=%(refname:short)")).toBe("main");
    expect(git("rev-list", "--count", "HEAD")).toBe("1");
    expect(git("log", "-1", "--format=%s")).toBe("chore: initialize agent docs and git rules");
    const tracked = git("ls-tree", "-r", "--name-only", "HEAD").split("\n");
    expect(tracked).toEqual(
      expect.arrayContaining([
        "README.md",
        "AGENTS.md",
        ".gitignore",
        ".agents/skills/fill-docs/SKILL.md",
        ".claude/skills/fill-docs",
        ".githooks/pre-push",
      ]),
    );
    expect(tracked).not.toContain("notes.txt");
    expect(git("status", "--short")).toBe("A  notes.txt");
    expect(cli(repo, "doctor").status).toBe(0);
  });

  it("never commits in a repo with history", () => {
    const repo = tempRepo();
    writeFileSync(join(repo, "a.txt"), "a\n");
    run(repo, "git", ["add", "a.txt"]);
    run(repo, "git", ["commit", "-q", "-m", "chore: start"]);
    const r = cli(repo, "--yes");
    expect(r.out).toContain("Nothing was committed, because the repo already has commits.");
    expect(r.out).toMatch(/Left uncommitted:\n[^]*  AGENTS\.md\n/);
    expect(run(repo, "git", ["rev-list", "--count", "HEAD"]).out.trim()).toBe("1");

    const again = cli(repo, "--yes");
    expect(again.out).toContain("No files needed writing");
    expect(again.out).not.toContain("committed");
    expect(suggestedCommands(again.out)).toEqual([]);

    chmodSync(join(repo, ".githooks/pre-push"), 0o644);
    expect(cli(repo, "--yes").out).toContain("Wrote 1 file(s)");
    expect(cli(repo, "doctor").status).toBe(0);
  });

  it("--commit makes one commit that passes its own hooks, once, and stops on main without --commit-branch", () => {
    const repo = tempRepo();
    const git = (...args: string[]) => run(repo, "git", args).out.trim();
    writeFileSync(join(repo, "README.md"), "# x\n");
    git("add", ".");
    git("commit", "-qm", "chore: start");
    const flags = [
      "--yes",
      "--commit",
      "--commit-message",
      "chore: initialize project",
      "--docs-checks",
      "frontmatter,size,links,budget",
    ];

    const onMain = cli(repo, ...flags);
    expect(onMain).toMatchObject({
      status: 1,
      out: expect.stringContaining("main is a protected branch"),
    });
    expect(JSON.parse(cli(repo, ...flags, "--json").out).commitConflicts).toEqual([
      expect.stringContaining("main is a protected branch"),
    ]);
    expect(git("status", "--porcelain")).toBe("");

    git("switch", "-qc", "chore/setup");
    expect(cli(repo, ...flags).status).toBe(0);
    expect(git("log", "--format=%s")).toBe("chore: initialize project\nchore: start");
    expect(git("status", "--porcelain")).toBe("");
    expect(cli(repo, ...flags)).toMatchObject({
      status: 0,
      out: expect.stringContaining("committed nothing, because nothing changed"),
    });
    expect(git("rev-list", "--count", "HEAD")).toBe("2");

    git("switch", "-q", "main");
    const planned = JSON.parse(cli(repo, ...flags, "--commit-branch", "--json").out);
    expect(planned.operations).toContainEqual(
      expect.objectContaining({
        kind: "git-commit",
        target: "chore/init-bruv",
        newBranchFrom: "main",
      }),
    );
    expect(cli(repo, ...flags, "--commit-branch").status).toBe(0);
    expect(git("log", "--format=%s %D")).toBe(
      "chore: initialize project HEAD -> chore/init-bruv\nchore: start main",
    );
  });

  it.each([
    {
      docsChecks: "frontmatter,size,links,budget",
      trailer: "Docs-Skip: first setup creates the project docs",
    },
    { docsChecks: "frontmatter,size,links", trailer: "" },
  ])(
    "prints commands that pass its own hooks, and a commit step that can be retried ($docsChecks)",
    ({ docsChecks, trailer }) => {
      const repo = tempRepo();
      const git = (...args: string[]) => run(repo, "git", args).out.trim();
      writeFileSync(join(repo, "README.md"), "# x\n");
      git("add", ".");
      git("commit", "-qm", "chore: start");
      const start = git("rev-parse", "HEAD");

      const init = cli(repo, "--yes", "--docs-checks", docsChecks, "--protected", "main");
      expect(init.status).toBe(0);
      expect(git("config", "core.hooksPath")).toBe(".githooks");
      expect(git("rev-parse", "HEAD")).toBe(start);

      const commands = suggestedCommands(init.out);
      expect(commands).toHaveLength(2);
      const [branchStep, commitStep] = commands.map(
        (command) => () => run(repo, "sh", ["-c", command]),
      );
      expect(branchStep!().status).toBe(0);
      const page = join(repo, "docs/PROJECT.md");
      const written = readFileSync(page, "utf8");
      writeFileSync(page, "# No frontmatter\n");
      expect(commitStep!()).toMatchObject({
        status: 1,
        out: expect.stringContaining("docs/PROJECT.md"),
      });
      expect(git("rev-parse", "HEAD")).toBe(start);

      writeFileSync(page, written);
      expect(commitStep!()).toMatchObject({ status: 0 });
      expect(git("rev-parse", "HEAD^")).toBe(start);
      expect(git("rev-parse", "main")).toBe(start);
      expect(git("log", "-1", "--format=%(trailers:only)")).toBe(trailer);
      expect(git("status", "--porcelain")).toBe("");
    },
  );

  it("sets up a messy repo with a remote and its own hooks without touching the developer's work", () => {
    const remote = tempDir();
    run(remote, "git", ["init", "-q", "--bare", "-b", "main"]);
    const repo = tempRepo();
    const git = (...args: string[]) => run(repo, "git", args).out;
    const write = (path: string, text: string) => writeFileSync(join(repo, path), text);
    const hookLog = join(tempDir(), "log");
    mkdirSync(join(repo, ".husky"));
    mkdirSync(join(repo, "src"));
    write(".husky/pre-commit", `#!/bin/sh\necho ran >> '${hookLog}'\n`);
    chmodSync(join(repo, ".husky/pre-commit"), 0o755);
    write("package.json", '{"name":"messy","description":"A messy repo."}\n');
    write("README.md", "# Mine\n");
    for (const name of ["staged", "partly", "renamed", "deleted", "unstaged"])
      write(`src/${name}.js`, `// ${name}\n`);
    git("add", ".");
    git("commit", "-qm", "chore: start");
    git("remote", "add", "origin", remote);
    git("push", "-q", "origin", "main");
    git("config", "core.hooksPath", ".husky");

    git("mv", "src/renamed.js", "src/moved.js");
    git("rm", "-q", "src/deleted.js");
    write("src/staged.js", "staged\n");
    write("src/partly.js", "staged\n");
    write("README.md", "# Mine, staged\n");
    git("add", "src/staged.js", "src/partly.js", "README.md");
    write("src/partly.js", "staged, then edited\n");
    write("src/unstaged.js", "edited\n");
    write("src/untracked.js", "new\n");
    const own = ["src", "README.md", "package.json", ".husky"];
    const developersWork = () => [
      git("diff", "--cached", "--", ...own),
      git("diff", "--", ...own),
      git("status", "--porcelain", "--", ...own),
    ];
    const [before, files, start, refs] = [
      developersWork(),
      snapshot(repo),
      git("rev-parse", "HEAD"),
      git("ls-remote", "origin"),
    ];

    const init = cli(repo, "--yes", "--github");
    expect(init.status).toBe(0);
    expect(init.out).toContain("skip   human     README.md (exists)");
    expect(init.out).toContain("Remote origin already exists");
    expect(init.out).toContain("core.hooksPath is already '.husky'");
    expect(git("config", "core.hooksPath")).toBe(".husky\n");
    expect(snapshot(repo)).toMatchObject(files);
    expect(git("rev-parse", "HEAD")).toBe(start);
    expect(developersWork()).toEqual(before);

    for (const command of suggestedCommands(init.out))
      expect(run(repo, "sh", ["-c", command]).status).toBe(0);
    expect(readFileSync(hookLog, "utf8")).toBe("ran\n");
    expect(developersWork()).toEqual(before);
    const created = init.out
      .split("\n")
      .flatMap((line) => line.match(/^create \S+ +(\S+)/)?.[1] ?? []);
    expect(git("show", "--name-only", "--format=", "HEAD").trim().split("\n").sort()).toEqual(
      created.sort(),
    );
    expect(git("status", "--porcelain")).toBe(before[2]);

    followChainingHelp(repo, init.out);
    expect(cli(repo, "doctor")).toMatchObject({ status: 0, out: expect.not.stringContaining("✗") });
    expect(cli(repo, "--yes").out).toContain("No files needed writing");

    writeFileSync(hookLog, "");
    expect(run(repo, "git", ["commit", "-m", "no type"])).toMatchObject({
      status: 1,
      out: expect.stringContaining("no type"),
    });
    expect(readFileSync(hookLog, "utf8")).toBe("ran\n");
    expect(run(repo, "git", ["push", "origin", "HEAD:main"])).toMatchObject({
      status: 1,
      out: expect.stringContaining("'main' is protected"),
    });
    expect(git("ls-remote", "origin")).toBe(refs);
  });

  it("stops before writing anything when it would change a file with staged changes, and names it", () => {
    const repo = tempRepo();
    const git = (...args: string[]) => run(repo, "git", args).out;
    expect(cli(repo, "--yes").status).toBe(0);
    const hook = join(repo, ".githooks/pre-push");
    writeFileSync(hook, `${readFileSync(hook, "utf8")}# mine\n`);
    git("add", ".githooks/pre-push");
    git("rm", "-q", "docs/PROJECT.md");
    writeFileSync(join(repo, "notes.txt"), "mine\n");
    git("add", "notes.txt");
    const [files, index] = [snapshot(repo), git("ls-files", "-s")];
    for (const flags of [[], ["--dry-run"], ["--fill", "claude"]]) {
      const r = cli(repo, "--yes", "--name", "x", ...flags);
      expect(r.status).toBe(1);
      expect(r.out).toContain(
        "have staged changes, so it can't go on:\n  .githooks/pre-push\n  docs/PROJECT.md\nCommit",
      );
      expect(r.out).toContain("Nothing was written.");
    }
    expect(snapshot(repo)).toEqual(files);
    expect(git("ls-files", "-s")).toBe(index);
    expect(git("rev-list", "--count", "HEAD")).toBe("1\n");
  });

  it("stops before writing anything when it would write through symlinks, and names each once", () => {
    const repo = tempDir();
    mkdirSync(join(repo, "documentation"));
    writeFileSync(join(repo, "documentation/mine.md"), "mine\n");
    symlinkSync("documentation", join(repo, "docs"));
    symlinkSync("gone.md", join(repo, "CLAUDE.md"));
    const entries = () => readdirSync(repo, { recursive: true, encoding: "utf8" }).sort();
    const before = entries();
    for (const flags of [["--dry-run"], []]) {
      const r = cli(repo, "--yes", "--git-init", ...flags);
      expect(r.status).toBe(1);
      expect(r.out).toContain("so it can't go on:\n  CLAUDE.md\n  docs\nReplace each link");
      expect(r.out).toContain("Nothing was written.");
    }
    const json = cli(repo, "--json", "--git-init");
    expect(json.status).toBe(0);
    expect(JSON.parse(json.out)).toMatchObject({
      linkConflicts: ["CLAUDE.md", "docs"],
      stagedConflicts: [],
    });
    expect(entries()).toEqual(before);
    expect(readFileSync(join(repo, "documentation/mine.md"), "utf8")).toBe("mine\n");
  });

  it("--fill fills the docs before the init commit, so they land on main with no extra branch", () => {
    const repo = tempRepo();
    const bin = tempDir();
    const argsFile = join(bin, "args");
    // A stand-in agent: records how it was called, resolves every TODO by deleting its line, and adds a doc.
    writeFileSync(
      join(bin, "claude"),
      [
        "#!/bin/sh",
        'printf "%s\\n" "$@" > "$FILL_ARGS"',
        "grep -rl 'TODO(maintainer)' AGENTS.md README.md docs | xargs perl -ni -e 'print unless /TODO\\(maintainer\\)/'",
        "printf '# Counting\\n' > docs/internals/04_counting.md",
        "",
      ].join("\n"),
    );
    chmodSync(join(bin, "claude"), 0o755);
    const r = spawnSync(
      process.execPath,
      [cliPath, "--yes", "--fill", "claude", "--context", "Only finance uses it."],
      {
        cwd: repo,
        env: { ...process.env, PATH: `${bin}:${process.env.PATH}`, FILL_ARGS: argsFile },
        encoding: "utf8",
      },
    );
    expect(r.stdout + r.stderr).toContain("ℹ 0 TODO(maintainer) item(s) left");
    expect(r.stdout).toContain("Committed them with the filled docs as the first commit on main.");
    expect(r.status).toBe(0);

    const git = (...args: string[]) => run(repo, "git", args).out.trim();
    expect(git("branch", "--format=%(refname:short)")).toBe("main");
    expect(git("rev-list", "--count", "HEAD")).toBe("1");
    expect(git("status", "--short")).toBe("");
    expect(git("show", "HEAD:AGENTS.md")).not.toContain("TODO(maintainer)");
    expect(git("ls-tree", "-r", "--name-only", "HEAD").split("\n")).toContain(
      "docs/internals/04_counting.md",
    );

    const args = readFileSync(argsFile, "utf8");
    expect(args).toContain("-p");
    expect(args).toContain(".agents/skills/fill-docs/SKILL.md");
    expect(args).toContain("Only finance uses it.");
    expect(git("grep", "-l", "Only finance", "HEAD")).toBe("");
  });

  it("survives Ctrl-C during the agent, and says what is left uncommitted", () => {
    const repo = tempRepo();
    const bin = tempDir();
    // Ctrl-C reaches both processes. This agent handles it and exits cleanly, as a real one may.
    writeFileSync(join(bin, "claude"), "#!/bin/sh\necho x > docs/new.md\nkill -INT $PPID\n", {
      mode: 0o755,
    });
    const r = run(repo, process.execPath, [cliPath, "--yes", "--fill", "claude"], {
      PATH: `${bin}:${process.env.PATH}`,
    });
    expect(r.status).toBe(1);
    expect(r.out).toContain("Nothing was committed, because claude was interrupted.");
    expect(r.out).toMatch(/Left uncommitted:\n[^]*  docs\/new\.md\n/);
    expect(run(repo, "git", ["rev-list", "--all", "--count"]).out).toBe("0\n");
  });

  it("rejects --context when no agent would get it, before writing anything", () => {
    const repo = tempRepo();
    const r = cli(repo, "--yes", "--context", "Only finance uses it.");
    expect(r.status).toBe(1);
    expect(r.out).toContain("Add --fill <claude|codex>.");
    expect(Object.keys(snapshot(repo))).toEqual([]);
    expect(cli(repo, "--yes", "--dry-run", "--context", " ").status).toBe(0);
  });

  it("rejects an unknown --fill agent before writing anything", () => {
    const repo = tempRepo();
    const r = cli(repo, "--yes", "--fill", "nope");
    expect(r.status).toBe(1);
    expect(r.out).toContain("--fill takes one of: claude, codex");
    expect(Object.keys(snapshot(repo))).toEqual([]);
  });

  it("init-user-config creates a user config that changes no defaults, and never replaces an existing one", () => {
    const xdg = tempDir();
    const create = (...args: string[]) =>
      run(xdg, process.execPath, [cliPath, "init-user-config", ...args], { XDG_CONFIG_HOME: xdg });
    const file = join(xdg, "init-bruv/config.yaml");

    expect(create("--dry-run")).toEqual({ status: 0, out: `Dry run: ${file} would be created.\n` });
    expect(existsSync(file)).toBe(false);

    expect(create()).toEqual({ status: 0, out: `Created ${file}\n` });
    const created = readFileSync(file, "utf8");
    expect(parseConfig(created, file)).toEqual({ layer: {}, errors: [] });
    expect(parseConfig(created.replace(/^# (?=\w+:|  )/gm, ""), file).errors).toEqual([]);

    writeFileSync(file, "github: true\n");
    expect(create()).toEqual({ status: 0, out: `${file} already exists, so it was left alone.\n` });
    expect(readFileSync(file, "utf8")).toBe("github: true\n");

    rmSync(file);
    writeFileSync(join(xdg, "init-bruv/config.yml"), "github: true\n");
    create();
    expect(existsSync(file)).toBe(false);
  });

  it("config defaults answer wizard questions and --yes flags, merged user then project", () => {
    const repo = tempRepo();
    const xdg = tempDir();
    mkdirSync(join(xdg, "init-bruv"), { recursive: true });
    writeFileSync(join(xdg, "init-bruv/config.yaml"), "protected: [dev]\nname: from-user\n");
    writeFileSync(
      join(repo, ".init-bruv.yaml"),
      [
        "protected: [trunk]",
        "github: false",
        "references:",
        "  - name: toolkit",
        "    path: ../toolkit",
        "    about: Shared helpers",
        "",
      ].join("\n"),
    );
    const r = spawnSync(process.execPath, [cliPath, "init", "--yes"], {
      cwd: repo,
      env: { ...process.env, XDG_CONFIG_HOME: xdg },
      encoding: "utf8",
    });
    expect(r.stderr).toBe("");
    expect(r.status).toBe(0);
    const prePush = readFileSync(join(repo, ".githooks/pre-push"), "utf8");
    expect(prePush).toContain('PROTECTED="trunk"');
    const agents = readFileSync(join(repo, "AGENTS.md"), "utf8");
    expect(agents).toContain("# from-user");
    expect(agents).toContain("## References");
    expect(agents).toContain("- `toolkit` — Shared helpers");
  });

  it("keeps using config and hooks from before the rename to init-bruv", () => {
    const repo = tempRepo();
    const xdg = tempDir();
    mkdirSync(join(xdg, "ichbtrv-init"));
    writeFileSync(join(xdg, "ichbtrv-init/config.yaml"), "name: from-former-user\n");
    writeFileSync(join(repo, ".ichbtrv-init.yaml"), "protected: [trunk]\n");
    mkdirSync(join(repo, ".githooks"));
    writeFileSync(
      join(repo, ".githooks/pre-push"),
      "#!/bin/sh\n# managed by ichbtrv-init v7 — do not edit\n",
      { mode: 0o755 },
    );
    expect(run(repo, process.execPath, [cliPath, "--yes"], { XDG_CONFIG_HOME: xdg }).status).toBe(
      0,
    );
    const prePush = readFileSync(join(repo, ".githooks/pre-push"), "utf8");
    expect(prePush).toContain("# managed by init-bruv v");
    expect(prePush).toContain('PROTECTED="trunk"');
    expect(readFileSync(join(repo, "AGENTS.md"), "utf8")).toContain("# from-former-user");
  });

  it("config errors fail init and doctor with the file, key and expected type", () => {
    const repo = tempRepo();
    writeFileSync(join(repo, ".init-bruv.yaml"), "protcted: [main]\n");
    const init = cli(repo, "--yes");
    expect(init.status).toBe(1);
    expect(init.out).toContain(".init-bruv.yaml: protcted: expected one of:");
    expect(Object.keys(snapshot(repo))).toEqual([".init-bruv.yaml"]);
    const doc = cli(repo, "doctor");
    expect(doc.status).toBe(1);
    expect(doc.out).toContain("✗ Config files have errors");
    expect(doc.out).toContain("protcted");
  });

  it("refs syncs all three kinds, reports unchanged and updates, and keeps the old copy on failure", () => {
    const commit = (dir: string, message: string) => {
      run(dir, "git", ["add", "."]);
      run(dir, "git", ["commit", "-q", "-m", message]);
    };
    const toolkit = tempRepo();
    writeFileSync(join(toolkit, "a.txt"), "a\n");
    commit(toolkit, "chore: one");
    const lib = tempRepo();
    writeFileSync(join(lib, "lib.txt"), "v1\n");
    commit(lib, "chore: v1");
    run(lib, "git", ["tag", "v1"]);
    writeFileSync(join(lib, "lib.txt"), "v2\n");
    commit(lib, "chore: v2");
    run(lib, "git", ["tag", "v2"]);
    const notes = tempDir();
    writeFileSync(join(notes, "note.txt"), "one\n");

    const project = tempRepo();
    const configPath = join(project, ".init-bruv.yaml");
    const writeConfig = (refs: string | string[]) =>
      writeFileSync(configPath, `references:\n${Array.isArray(refs) ? refs.join("") : refs}`);
    writeConfig(
      [
        "  - name: toolkit",
        `    path: ${toolkit}`,
        "    about: Shared helpers",
        "  - name: lib",
        `    git: file://${lib}`,
        "    ref: v1",
        "  - name: notes",
        `    path: ${notes}`,
        "",
      ].join("\n"),
    );
    expect(cli(project, "init", "--yes").status).toBe(0);
    expect(readFileSync(join(project, "AGENTS.md"), "utf8")).toContain("## References");

    const dry = cli(project, "refs", "--dry-run");
    expect(dry.status).toBe(0);
    expect(dry.out).toContain(`add      external  toolkit: ${toolkit}`);
    expect(dry.out).toContain("add      external  lib: file://");
    expect(existsSync(join(project, ".references"))).toBe(false);

    const first = cli(project, "refs");
    expect(first.status).toBe(0);
    expect(first.out).toContain("added toolkit");
    expect(first.out).toContain("added lib");
    expect(first.out).toContain("added notes");
    expect(readFileSync(join(project, ".references/toolkit/a.txt"), "utf8")).toBe("a\n");
    expect(readFileSync(join(project, ".references/lib/lib.txt"), "utf8")).toBe("v1\n");
    expect(readFileSync(join(project, ".references/notes/note.txt"), "utf8")).toBe("one\n");
    expect(readFileSync(join(project, ".references/README.md"), "utf8")).toContain(
      "Shared helpers",
    );
    expect(readFileSync(join(project, ".references/.gitignore"), "utf8")).toBe("*\n");
    expect(readFileSync(join(project, ".references/.ignore"), "utf8")).toBe("!*\n");
    expect(run(project, "git", ["status", "--short"]).out).not.toContain(".references");

    const second = cli(project, "refs");
    expect(second.status).toBe(0);
    expect(second.out).toContain("unchanged toolkit");
    expect(second.out).toContain("unchanged lib");
    expect(second.out).toContain("unchanged notes");

    writeFileSync(join(toolkit, "b.txt"), "b\n");
    commit(toolkit, "chore: two");
    writeFileSync(join(notes, "note.txt"), "two\n");
    const third = cli(project, "refs");
    expect(third.status).toBe(0);
    expect(third.out).toContain("updated toolkit");
    expect(third.out).toContain("unchanged lib");
    expect(third.out).toContain("updated notes");
    expect(readFileSync(join(project, ".references/toolkit/b.txt"), "utf8")).toBe("b\n");

    writeConfig([`  - name: lib\n    git: file://${lib}\n    ref: v2\n`]);
    const moved = cli(project, "refs");
    expect(moved.status).toBe(0);
    expect(moved.out).toContain("updated lib");
    expect(readFileSync(join(project, ".references/lib/lib.txt"), "utf8")).toBe("v2\n");

    writeConfig(["  - name: toolkit\n    path: /nope/missing\n"]);
    const failed = cli(project, "refs");
    expect(failed.status).toBe(1);
    expect(failed.out).toContain("failed toolkit");
    expect(readFileSync(join(project, ".references/toolkit/a.txt"), "utf8")).toBe("a\n");
  });

  it.each([
    ["git URL", (repo: string) => `git: file://${repo}`],
    ["local path", (repo: string) => `path: ${repo}`],
  ])(
    "refs replaces a clone when its %s changes, and never shows the old repo as the new one",
    (_, source) => {
      const repoWith = (content: string) => {
        const repo = tempRepo();
        writeFileSync(join(repo, "a.txt"), content);
        run(repo, "git", ["add", "."]);
        run(repo, "git", ["commit", "-q", "-m", `chore: ${content}`]);
        return repo;
      };
      const [one, two] = [repoWith("one"), repoWith("two")];
      const project = tempRepo();
      const configure = (repo: string, ref = "") =>
        writeFileSync(
          join(project, ".init-bruv.yaml"),
          `references:\n  - name: lib\n    ${source(repo)}\n${ref}`,
        );
      const lib = join(project, ".references/lib");
      const content = () => readFileSync(join(lib, "a.txt"), "utf8");
      const readme = () => readFileSync(join(project, ".references/README.md"), "utf8");

      configure(one);
      expect(cli(project, "refs").out).toContain("added lib");
      writeFileSync(join(lib, "local.txt"), "an edit\n");
      configure(`${one}/`);
      expect(cli(project, "refs").out).toContain("unchanged lib");
      expect(existsSync(join(lib, "local.txt"))).toBe(true);
      expect(run(lib, "git", ["remote", "get-url", "origin"]).out).toContain(`${one}/\n`);

      for (const [repo, ref] of [
        [two, "    ref: gone\n"],
        [join(two, "gone"), ""],
      ] as const) {
        configure(repo, ref);
        const failed = cli(project, "refs");
        expect(failed.status).toBe(1);
        expect(failed.out).toMatch(/failed lib: .+; \.references\/lib still holds .+/);
        expect(failed.out).toContain(one);
        expect(content()).toBe("one");
        expect(existsSync(join(lib, "local.txt"))).toBe(true);
        expect(readdirSync(join(project, ".references")).sort()).toEqual([
          ".gitignore",
          ".ignore",
          "README.md",
          "lib",
        ]);
        expect(readme()).toContain("The last sync of `lib` failed");
        expect(cli(project, "doctor").out).toMatch(
          new RegExp(
            `ℹ lib: cloned from a different source \\(has .*${one}/, config has .*${repo}\\); run init-bruv refs`,
          ),
        );
      }

      configure(two);
      expect(cli(project, "refs", "--dry-run").out).toContain("replace  external  lib: ");
      expect(content()).toBe("one");
      const replaced = cli(project, "refs");
      expect(replaced.out).toContain("updated lib");
      expect(replaced.status).toBe(0);
      expect(content()).toBe("two");
      expect(readdirSync(lib).sort()).toEqual([".git", "a.txt"]);
      expect(readme()).not.toContain("failed");
      expect(cli(project, "refs").out).toContain("unchanged lib");
    },
  );

  it("refs owns .references/: it previews each file it will replace and touches nothing outside", () => {
    const notes = tempDir();
    writeFileSync(join(notes, "note.txt"), "one\n");
    const checkout = tempRepo();
    writeFileSync(join(checkout, "a.txt"), "a\n");
    run(checkout, "git", ["add", "."]);
    run(checkout, "git", ["commit", "-q", "-m", "chore: one"]);
    writeFileSync(join(checkout, "a.txt"), "uncommitted\n");
    const outside = join(tempDir(), "mine.txt");
    writeFileSync(outside, "mine\n");

    const project = tempRepo();
    writeFileSync(
      join(project, ".init-bruv.yaml"),
      `references:\n  - name: notes\n    path: ${notes}\n  - name: linked\n    git: file://${checkout}\n`,
    );
    writeFileSync(join(project, "README.md"), "# My project\n");
    writeFileSync(join(project, ".gitignore"), "mine\n");
    mkdirSync(join(project, ".references"));
    writeFileSync(join(project, ".references/README.md"), "# My own notes\n");
    symlinkSync(outside, join(project, ".references/.ignore"));
    symlinkSync(checkout, join(project, ".references/linked"));

    const before = snapshot(project);
    const dry = cli(project, "refs", "--dry-run");
    expect(dry.out).toContain("replace  generated .references/README.md\n");
    expect(dry.out).toContain("replace  managed   .references/.ignore\n");
    expect(dry.out).toContain("write    managed   .references/.gitignore\n");
    expect(snapshot(project)).toEqual(before);

    expect(cli(project, "refs").status).toBe(0);
    expect(readFileSync(join(project, ".references/README.md"), "utf8")).toContain(
      "owns everything in `.references/` and may replace it",
    );
    expect(readFileSync(outside, "utf8")).toBe("mine\n");
    expect(readFileSync(join(checkout, "a.txt"), "utf8")).toBe("uncommitted\n");
    expect(readFileSync(join(project, ".references/linked/a.txt"), "utf8")).toBe("a\n");
    expect(readFileSync(join(project, "README.md"), "utf8")).toBe("# My project\n");
    expect(readFileSync(join(project, ".gitignore"), "utf8")).toBe("mine\n");

    expect(cli(project, "refs", "--dry-run").out).not.toContain(".references/");
  });

  it("doctor reports reference state as notes without failing", () => {
    const toolkit = tempRepo();
    writeFileSync(join(toolkit, "a.txt"), "a\n");
    run(toolkit, "git", ["add", "."]);
    run(toolkit, "git", ["commit", "-q", "-m", "chore: one"]);
    run(toolkit, "git", ["tag", "v1"]);

    const project = tempRepo();
    const notes = tempDir();
    writeFileSync(join(notes, "note.txt"), "note\n");
    writeFileSync(
      join(project, ".init-bruv.yaml"),
      `references:\n  - name: toolkit\n    git: file://${toolkit}\n    ref: v1\n  - name: notes\n    path: ${notes}\n`,
    );
    expect(cli(project, "init", "--yes").status).toBe(0);
    expect(cli(project, "refs").status).toBe(0);

    const copy = join(project, ".references/toolkit");
    writeFileSync(join(copy, "drift.txt"), "drift\n");
    run(copy, "git", ["add", "."]);
    run(copy, "git", ["commit", "-q", "-m", "chore: drift"]);
    rmSync(join(project, ".references/notes"), { recursive: true, force: true });
    mkdirSync(join(project, ".references/stale"), { recursive: true });
    writeFileSync(join(project, ".references/stale/x.txt"), "x\n");

    const doc = cli(project, "doctor");
    expect(doc.status).toBe(0);
    expect(doc.out).toContain("ℹ toolkit: not at pinned ref v1; run init-bruv refs");
    expect(doc.out).toContain("ℹ notes: missing; run init-bruv refs");
    expect(doc.out).toContain("ℹ stale: in .references/ but no longer configured");
  });
});
