import { mkdirSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { apply } from "../src/application/setup/apply.ts";
import { plan } from "../src/domain/planning/plan.ts";
import { readRepoState } from "../src/infrastructure/filesystem/repo-state.ts";
import { templates } from "../src/infrastructure/filesystem/templates.ts";
import {
  classifyBaseline,
  classifyRun,
  selectBugs,
  type TestResult,
  validateCatalog,
} from "../templates/hooks/check-safety.mjs";
import { run, tempRepo } from "./helpers.ts";

// Every listed bug starts Vitest once.
vi.setConfig({ testTimeout: 60_000 });

const guest = {
  invariant: "Guests stay out.",
  file: "src/guard.ts",
  find: "role === 'admin'",
  replace: "true",
  test: "test/guard.test.ts",
  filter: "keeps guests out",
};

describe("validateCatalog", () => {
  const sources: Record<string, string> = {
    "src/guard.ts": "role === 'admin'; twice; twice",
    "test/guard.test.ts": "",
  };
  const errorsOf = (bug: object | string) =>
    validateCatalog(
      [{ name: "x.json", text: typeof bug === "string" ? bug : JSON.stringify(bug) }],
      (path) => sources[path],
    ).errors;

  it("accepts a bug that can be applied, and takes its id from the file name", () => {
    expect(errorsOf(guest)).toEqual([]);
    expect(
      validateCatalog(
        [{ name: "guest.json", text: JSON.stringify(guest) }],
        (path) => sources[path],
      ).bugs,
    ).toEqual([{ ...guest, id: "guest" }]);
  });

  it.each([
    ["{", "is not valid JSON"],
    ["[]", "must be a JSON object"],
    [{ ...guest, id: "x" }, 'unknown field "id"'],
    [{ ...guest, filter: " " }, '"filter" must not be empty'],
    [{ ...guest, replace: undefined }, '"replace" must be a string'],
    [{ ...guest, replace: guest.find }, "there is no bug"],
    [{ ...guest, find: "gone" }, "occurs 0 times"],
    [{ ...guest, find: "twice" }, "occurs 2 times"],
    [{ ...guest, file: "../guard.ts" }, "does not exist in the repo"],
    [{ ...guest, file: guest.test }, "not a test"],
    [{ ...guest, test: "test/none.test.ts" }, "does not exist in the repo"],
  ])("rejects %j", (bug, reason) => {
    expect(errorsOf(bug)).toEqual([expect.stringContaining(reason)]);
  });
});

it("selects one bug by id or a unique start of it", () => {
  const bugs = [{ id: "a" }, { id: "b" }, { id: "b-two" }];
  expect(selectBugs(bugs, undefined)).toEqual(bugs);
  expect(selectBugs(bugs, "b")).toEqual([{ id: "b" }]);
  expect(selectBugs(bugs, "b-")).toEqual([{ id: "b-two" }]);
  expect(() => selectBugs(bugs, "c")).toThrow(/matches no bug\. Valid ids:\n {2}a\n/);
});

describe("classifyRun", () => {
  const result = (status: TestResult["status"], name = guest.filter): TestResult => ({
    file: guest.test,
    name,
    status,
    message: "expected",
  });
  const ranWith = (tests: TestResult[], extra = {}) => ({
    timedOut: false,
    applied: true,
    stderr: "",
    report: { tests, errors: [] },
    ...extra,
  });
  const passing = new Set([guest.filter]);

  it("counts a bug as caught only when a test that passes without it fails", () => {
    expect(
      classifyRun(ranWith([result("failed"), result("skipped", "other")]), passing).result,
    ).toBe("caught");
    expect(classifyRun(ranWith([result("failed")]), new Set()).result).toBe("error");
    expect(classifyRun(ranWith([result("passed")]), passing).result).toBe("SURVIVED");
  });

  it.each([
    [ranWith([result("failed")], { timedOut: true }), "timed out"],
    [ranWith([], { report: undefined, stderr: "boom" }), "boom"],
    [ranWith([result("passed")], { applied: false }), "never loaded the file"],
    [
      ranWith([], { report: { tests: [], errors: [{ message: "Unexpected token" }] } }),
      "Unexpected token",
    ],
    [
      ranWith([], { report: { tests: [result("passed")], errors: [{ message: "late" }] } }),
      "outside the test: late",
    ],
  ])("never lets a run that proves nothing count: %#", (outcome, reason) => {
    expect(classifyRun(outcome, passing)).toEqual({
      result: "error",
      reason: expect.stringContaining(reason),
    });
  });

  it("needs the test to pass without the bug", () => {
    const baseline = (tests: TestResult[]) => classifyBaseline(guest, { tests, errors: [] });
    expect(baseline([result("passed")])).toEqual({ passing });
    expect(baseline([result("failed")]).reason).toContain("fails without the bug");
    expect(baseline([result("skipped")]).reason).toContain("matches the filter");
  });
});

const files = {
  "package.json": '{ "type": "module" }\n',
  "vitest.config.ts": 'export default { test: { setupFiles: ["./test/setup.ts"] } };\n',
  "test/setup.ts": "(globalThis as any).ready = true;\n",
  "src/guard.ts":
    "export const allowed = (role: string) => role === 'admin';\nexport const label = 'guard';\nexport const index = () => process.env.GIT_INDEX_FILE;\n",
  "hook.sh": "exit 1\n",
  "notes.txt": "nothing reads this\n",
  "test/guard.test.ts": [
    'import { readFileSync } from "node:fs";',
    'import { describe, expect, it } from "vitest";',
    'import { allowed, index, label } from "../src/guard.ts";',
    'describe("guard", () => { it("keeps guests out", () => expect(allowed("guest")).toBe(false)); });',
    'it("has a label (weak)", () => expect(label).toBeTypeOf("string"));',
    'it("is already broken", () => expect(1).toBe(2));',
    'it("runs outside git\'s own environment", () => expect(index()).toBeUndefined());',
    'it("runs with the project\'s setup", () => { expect((globalThis as any).ready).toBe(true); allowed("x"); });',
    'it("blocks in the hook", () => expect(readFileSync(new URL("../hook.sh", import.meta.url), "utf8")).toContain("exit 1"));',
  ].join("\n"),
};

it("fails for each bug the tests miss or that proves nothing, without changing a file", () => {
  const repo = tempRepo();
  const write = (path: string, content: string) => {
    mkdirSync(dirname(join(repo, path)), { recursive: true });
    writeFileSync(join(repo, path), content);
  };
  const answers = {
    name: "demo",
    description: "",
    protected: ["main"],
    docsChecks: [],
    docsMaxBytes: 20_000,
    architectureChecks: false,
    regressionTests: true,
    pushChecks: false,
    ci: false,
    ciCommands: [],
    releases: false,
    githubFiles: [],
    skills: [],
    github: false,
    fill: undefined,
  };
  apply(repo, plan(readRepoState(repo), answers, { interactive: false, templates }).ops, () => 0);
  const env = { VITEST: "", VITEST_POOL_ID: "", VITEST_WORKER_ID: "", NODE_ENV: "" };
  const runAll = () =>
    run(repo, "sh", [".githooks/run-checks", "--all"], {
      ...env,
      GIT_INDEX_FILE: join(repo, ".git/index"),
    });
  expect(runAll()).toEqual({
    status: 0,
    out: "[check-safety] ok — no bugs in regressions/ yet.\n",
  });

  for (const [path, content] of Object.entries(files)) write(path, content);
  symlinkSync(join(import.meta.dirname, "../node_modules"), join(repo, "node_modules"));
  const caught = {
    "caught-import": { ...guest, filter: "guard keeps guests out" },
    "caught-in-hook-env": {
      ...guest,
      find: "process.env.GIT_INDEX_FILE",
      replace: "1",
      filter: "runs outside git's own environment",
    },
    "caught-read": {
      ...guest,
      file: "hook.sh",
      find: "exit 1",
      replace: "exit 0",
      filter: "blocks in the hook",
    },
  };
  for (const [id, bug] of Object.entries(caught))
    write(`regressions/${id}.json`, JSON.stringify(bug));
  expect(runAll()).toEqual({
    status: 0,
    out: expect.stringContaining("[check-safety] ok — 3 / 3 regressions caught"),
  });

  const bad = {
    missed: { ...guest, filter: "has a label (weak)" },
    "missed-with-setup": { ...guest, filter: "runs with the project's setup" },
    "no-test": { ...guest, filter: "has a label .weak." },
    "red-test": { ...guest, filter: "is already broken" },
    syntax: { ...guest, replace: "(" },
    unread: { ...guest, file: "notes.txt", find: "nothing", replace: "" },
  };
  for (const [id, bug] of Object.entries(bad)) write(`regressions/${id}.json`, JSON.stringify(bug));
  const { status, out } = run(repo, process.execPath, [".githooks/check-safety.mjs"], env);
  expect(status).toBe(1);
  expect(out).toContain("[check-safety] FAIL: 3 / 9 regressions caught");
  expect(out).toContain(
    'No targeted test fails when this breaks: Guests stay out.\n  Ran: test/guard.test.ts -t "has a label (weak)"',
  );
  expect(
    out
      .split("\n")
      .filter((line) => /^[\w-]+: (SURVIVED|error)/.test(line))
      .sort(),
  ).toEqual([
    "missed-with-setup: SURVIVED: 1 targeted test still passed",
    "missed: SURVIVED: 1 targeted test still passed",
    'no-test: error: no test in test/guard.test.ts matches the filter "has a label .weak."',
    'red-test: error: "is already broken" fails without the bug. Fix that test first',
    expect.stringMatching(
      /^syntax: error: no test ran with the bug\. "replace" must leave valid code: /,
    ),
    "unread: error: the test never loaded the file, so it can't notice a bug in it",
  ]);
  for (const [path, content] of Object.entries(files))
    expect(readFileSync(join(repo, path), "utf8")).toBe(content);

  write("safety-bugs/old.json", JSON.stringify(guest));
  expect(runAll()).toEqual({
    status: 1,
    out: expect.stringContaining("git mv safety-bugs/*.json regressions/"),
  });
});
