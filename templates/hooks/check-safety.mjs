#!/usr/bin/env node
// managed by init-bruv v{{version}} — do not edit
/**
 * Proves that the tests protecting safety-critical code would notice if it
 * broke. A passing suite doesn't show that: a test can pass without checking
 * anything.
 *
 * Each JSON file in `regressions/` is a bug that must never ship. This applies
 * one at a time in memory, runs the test it names, and fails unless that test
 * fails. A test must also pass without the bug, or its failure proves nothing.
 * Your files are never changed.
 *
 * check-safety-worker.mjs runs the tests, in a process of its own per bug, and
 * check-safety-inject.mjs applies the bug there.
 */
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { stripVTControlCharacters } from "node:util";
import { git, plural, runCheck } from "./check-lib.mjs";

const NAME = "check-safety";
const CATALOG = "regressions";
const FORMER_CATALOG = "safety-bugs";
const WORKER = fileURLToPath(new URL("./check-safety-worker.mjs", import.meta.url));
const INJECT = new URL("./check-safety-inject.mjs", import.meta.url).href;
const FIELDS = ["invariant", "file", "find", "replace", "test", "filter"];
const TEST_FILE = /\.(?:test|spec)\.[cm]?[jt]sx?$/;
const TIMEOUT_MS = 120_000;

const USAGE = `Usage: node .githooks/${NAME}.mjs [options]

Applies each bug in ${CATALOG}/ in memory, runs the test that should notice, and
fails unless that test fails. Needs Vitest 3 or later.

  --dry-run            validate the bugs only; run no tests
  --only <id>          run one bug, named by its file name or a unique start of it
  --concurrency <n>    test files to run at the same time (default: min(6, CPUs))
  --verbose            print the first failure each bug produced
  --all                what run-checks passes; the same as no options
`;

function isRepoPath(value) {
  return (
    !value.includes("\\") &&
    !path.posix.isAbsolute(value) &&
    path.posix.normalize(value) === value &&
    !value.startsWith("..")
  );
}

/**
 * Validates catalog entries without touching disk. `entries` are `{ name, text }` pairs; `readFile`
 * returns the text of a path in the repo, or undefined when it is missing. Returns the usable bugs
 * and one actionable message per violation.
 */
export function validateCatalog(entries, readFile) {
  const bugs = [];
  const errors = [];
  for (const { name, text } of entries) {
    const before = errors.length;
    const fail = (reason) => errors.push(`${CATALOG}/${name}: ${reason}`);
    let bug;
    try {
      bug = JSON.parse(text);
    } catch (error) {
      fail(`is not valid JSON (${error.message}).`);
      continue;
    }
    if (typeof bug !== "object" || bug === null || Array.isArray(bug)) {
      fail("must be a JSON object.");
      continue;
    }
    for (const key of Object.keys(bug)) {
      if (!FIELDS.includes(key)) fail(`has unknown field "${key}". Fields: ${FIELDS.join(", ")}.`);
    }
    for (const field of FIELDS) {
      if (typeof bug[field] !== "string") fail(`"${field}" must be a string.`);
      else if (field !== "replace" && !bug[field].trim()) fail(`"${field}" must not be empty.`);
    }
    if (errors.length > before) continue;

    if (bug.find === bug.replace) fail('"replace" equals "find", so there is no bug.');
    const source = isRepoPath(bug.file) ? readFile(bug.file) : undefined;
    if (TEST_FILE.test(bug.file)) {
      fail(`"file" must be the code a test protects, not a test; got "${bug.file}".`);
    } else if (source === undefined) {
      fail(`"file" ${bug.file} does not exist in the repo.`);
    } else {
      const count = source.split(bug.find).length - 1;
      if (count !== 1) {
        fail(
          `"find" must occur exactly once in ${bug.file} but occurs ${plural(count, "time")}. Update it to the current code.`,
        );
      }
    }
    if (!isRepoPath(bug.test) || readFile(bug.test) === undefined) {
      fail(`"test" ${bug.test} does not exist in the repo.`);
    }
    if (errors.length === before) bugs.push({ ...bug, id: name.replace(/\.json$/, "") });
  }
  return { bugs, errors };
}

export function loadCatalog(root) {
  const list = (folder) => {
    const names = fs.existsSync(folder) ? fs.readdirSync(folder) : [];
    return names.filter((name) => name.endsWith(".json")).sort();
  };
  const folder = path.join(root, CATALOG);
  const entries = list(folder).map((name) => ({
    name,
    text: fs.readFileSync(path.join(folder, name), "utf8"),
  }));
  const { bugs, errors } = validateCatalog(entries, (file) => {
    const absolute = path.join(root, file);
    return fs.statSync(absolute, { throwIfNoEntry: false })?.isFile()
      ? fs.readFileSync(absolute, "utf8")
      : undefined;
  });
  const former = list(path.join(root, FORMER_CATALOG)).length;
  if (former > 0) {
    errors.unshift(
      `${FORMER_CATALOG}/ is now called ${CATALOG}/, and still holds ${plural(former, "bug")} that would not be checked. Move them: mkdir -p ${CATALOG} && git mv ${FORMER_CATALOG}/*.json ${CATALOG}/`,
    );
  }
  return { bugs, errors };
}

/** Resolves `--only`: an exact id, else the single id it starts. */
export function selectBugs(bugs, only) {
  if (only === undefined) return bugs;
  const exact = bugs.filter((bug) => bug.id === only);
  const matches = exact.length > 0 ? exact : bugs.filter((bug) => bug.id.startsWith(only));
  if (matches.length === 1) return matches;
  const problem = matches.length === 0 ? "matches no bug" : "is ambiguous";
  throw new Error(
    `--only "${only}" ${problem}. Valid ids:\n${bugs.map((bug) => `  ${bug.id}`).join("\n")}`,
  );
}

const TIMED_OUT = `timed out after ${TIMEOUT_MS / 1000}s`;

/** Why a test can't prove anything because of how it behaves without the bug, or the names of the tests that pass. */
export function classifyBaseline(bug, report) {
  const filter = bug.filter.replaceAll(" > ", " ");
  const selected = report.tests.filter(
    (test) => test.file === bug.test && test.status !== "skipped" && test.name.includes(filter),
  );
  const broken = selected.find((test) => test.status === "failed");
  if (broken) return { reason: `"${broken.name}" fails without the bug. Fix that test first` };
  if (selected.length === 0) {
    const error = report.errors.find(({ file }) => file === bug.test);
    return {
      reason: error?.message ?? `no test in ${bug.test} matches the filter "${bug.filter}"`,
    };
  }
  return { passing: new Set(selected.map((test) => test.name)) };
}

/**
 * Decides what one run with a bug proves. `run` is `{ timedOut, applied, report, stderr }`, where
 * `applied` says whether anything loaded the broken file; `passing` is the set of test names that
 * passed without the bug.
 */
export function classifyRun(run, passing) {
  const error = (reason) => ({ result: "error", reason });
  if (run.timedOut) return error(TIMED_OUT);
  if (run.report === undefined)
    return error(`the test run stopped early: ${run.stderr || "no output"}`);
  if (!run.applied) return error("the test never loaded the file, so it can't notice a bug in it");
  const ran = run.report.tests.filter((test) => test.status !== "skipped");
  const failed = ran.filter((test) => test.status === "failed");
  const [firstError] = run.report.errors;
  if (ran.length === 0) {
    return error(
      `no test ran with the bug. "replace" must leave valid code: ${firstError?.message ?? "no error given"}`,
    );
  }
  if (failed.length === 0) {
    return firstError
      ? error(`an error outside the test: ${firstError.message}`)
      : { result: "SURVIVED", reason: `${plural(ran.length, "targeted test")} still passed` };
  }
  const unproven = failed.find((test) => !passing.has(test.name));
  if (unproven) return error(`"${unproven.name}" failed but did not pass without the bug`);
  return { result: "caught", reason: failed[0].message };
}

const running = new Set();

/** A test may start processes of its own, so stop the whole group. Windows has no groups. */
function stop(child) {
  try {
    if (process.platform === "win32") child.kill("SIGKILL");
    else process.kill(-child.pid, "SIGKILL");
  } catch {
    // It has already exited.
  }
}

function runTests(scratch, label, { tests, filters, bug }) {
  const output = path.join(scratch, `${label}.json`);
  const marker = path.join(scratch, `${label}.applied`);
  const env = { ...process.env, VITEST_FS_MODULE_CACHE: "false" };
  // Inside a git hook these point at this repo, so git commands in the tests' own repos would change this one instead.
  for (const name of git(["rev-parse", "--local-env-vars"]).toString().trim().split("\n"))
    delete env[name];
  env.INIT_BRUV_SAFETY_RUN = JSON.stringify({
    tests,
    filters,
    output,
    singleWorker: bug !== undefined,
  });
  delete env.INIT_BRUV_REGRESSION;
  if (bug) {
    env.INIT_BRUV_REGRESSION = JSON.stringify({
      path: path.resolve(bug.file),
      find: bug.find,
      replace: bug.replace,
      marker,
    });
    env.NODE_OPTIONS = `${env.NODE_OPTIONS ?? ""} --import=${INJECT}`.trim();
  }
  const started = performance.now();
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [WORKER], {
      env,
      stdio: ["ignore", "ignore", "pipe"],
      detached: process.platform !== "win32",
    });
    running.add(child);
    let stderr = "";
    child.stderr.setEncoding("utf8").on("data", (chunk) => {
      stderr = (stderr + chunk).slice(-2000);
    });
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      stop(child);
    }, TIMEOUT_MS);
    child.once("error", reject);
    child.once("close", () => {
      clearTimeout(timer);
      running.delete(child);
      resolve({
        applied: fs.existsSync(marker),
        durationMs: performance.now() - started,
        report:
          !timedOut && fs.existsSync(output)
            ? JSON.parse(fs.readFileSync(output, "utf8"))
            : undefined,
        stderr: stripVTControlCharacters(stderr).trim(),
        timedOut,
      });
    });
  });
}

async function runBaseline(scratch, bugs) {
  const tests = [...new Set(bugs.map((bug) => bug.test))];
  const filters = [...new Set(bugs.map((bug) => bug.filter))];
  const run = await runTests(scratch, "baseline", { tests, filters });
  if (run.timedOut) throw new Error(`the tests ${TIMED_OUT} without any bug`);
  if (run.report === undefined)
    throw new Error(`the tests can't run: ${run.stderr || "no output"}`);
  return run;
}

export function parseConcurrency(value) {
  if (!/^[1-9]\d*$/.test(value ?? "")) {
    throw new Error(`--concurrency must be a positive integer; got "${value ?? ""}".`);
  }
  return Number(value);
}

function parseArgs(argv) {
  const options = {
    concurrency: undefined,
    dryRun: false,
    help: false,
    only: undefined,
    verbose: false,
  };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === "--all") continue;
    else if (arg === "--dry-run") options.dryRun = true;
    else if (arg === "--verbose") options.verbose = true;
    else if (arg === "--help" || arg === "-h") options.help = true;
    else if (arg === "--concurrency") options.concurrency = parseConcurrency(argv[(index += 1)]);
    else if (arg === "--only") {
      options.only = argv[(index += 1)];
      if (options.only === undefined)
        throw new Error("--only needs a bug's id or the start of one.");
    } else throw new Error(`unknown argument "${arg}".\n\n${USAGE}`);
  }
  return options;
}

/** Runs `worker` on every item, at most `concurrency` at a time. */
export async function runWithConcurrency(items, concurrency, worker) {
  let nextIndex = 0;
  const runWorker = async () => {
    while (nextIndex < items.length) await worker(items[nextIndex++]);
  };
  await Promise.all(Array.from({ length: Math.min(concurrency, items.length) }, runWorker));
}

const seconds = (ms) => `${(ms / 1000).toFixed(1)}s`;

function printTable(bugs) {
  const cells = (bug) => [bug.id, bug.file, bug.test];
  const header = ["id", "target", "test", "result", "duration"];
  const widths = header.map((title, column) =>
    Math.max(title.length, ...bugs.map((bug) => (cells(bug)[column] ?? "SURVIVED").length)),
  );
  const print = (row) =>
    console.log(
      row
        .map((cell, column) => cell.padEnd(widths[column]))
        .join("  ")
        .trimEnd(),
    );
  print(header);
  print(widths.map((width) => "-".repeat(width)));
  return (bug, outcome) => print([...cells(bug), outcome.result, seconds(outcome.durationMs)]);
}

function explain({ bug, outcome }) {
  console.log(`${bug.id}: ${outcome.result}: ${outcome.reason}`);
  if (outcome.result !== "SURVIVED") return;
  console.log(`  No targeted test fails when this breaks: ${bug.invariant}`);
  console.log(`  Ran: ${bug.test} -t ${JSON.stringify(bug.filter)}`);
  console.log("  Fix or add the test. Don't change the bug to make this pass.");
}

async function runBugs(bugs, options) {
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), `${NAME}-`));
  process.once("exit", () => {
    for (const child of running) stop(child);
    fs.rmSync(scratch, { force: true, recursive: true });
  });
  process.once("SIGINT", () => process.exit(130));
  process.once("SIGTERM", () => process.exit(143));

  const started = performance.now();
  const baseline = await runBaseline(scratch, bugs);
  const proofs = new Map(bugs.map((bug) => [bug, classifyBaseline(bug, baseline.report)]));
  const proven = bugs.filter((bug) => proofs.get(bug).passing).length;
  console.log(
    `baseline: the targeted tests of ${proven} / ${bugs.length} bugs pass without a bug (${seconds(baseline.durationMs)})\n`,
  );

  // Tests that share a port or a folder could fail each other, which would look like a caught bug. So a test file never
  // runs beside itself, and a project that runs its test files one by one keeps it that way.
  const isParallel = baseline.report.fileParallelism;
  const concurrency =
    options.concurrency ?? (isParallel ? Math.min(6, os.availableParallelism()) : 1);
  const byTest = [...new Set(bugs.map((bug) => bug.test))].map((test) =>
    bugs.filter((bug) => bug.test === test),
  );
  const printRow = printTable(bugs);
  const outcomes = [];
  await runWithConcurrency(byTest, concurrency, async (group) => {
    for (const bug of group) {
      const { passing, reason } = proofs.get(bug);
      let outcome = { result: "error", reason, durationMs: 0 };
      if (passing) {
        const run = await runTests(scratch, bug.id, {
          tests: [bug.test],
          filters: [bug.filter],
          bug,
        });
        outcome = { ...classifyRun(run, passing), durationMs: run.durationMs };
      }
      printRow(bug, outcome);
      outcomes.push({ bug, outcome });
    }
  });

  const explained = outcomes.filter(
    ({ outcome }) => outcome.result !== "caught" || options.verbose,
  );
  if (explained.length > 0) console.log("");
  explained.forEach(explain);
  const caught = outcomes.filter(({ outcome }) => outcome.result === "caught").length;
  console.log(
    `\n[${NAME}] ${caught === bugs.length ? "ok —" : "FAIL:"} ${caught} / ${bugs.length} regressions caught in ${seconds(performance.now() - started)}`,
  );
  return caught === bugs.length ? 0 : 1;
}

async function main(argv) {
  const options = parseArgs(argv);
  if (options.help) {
    console.log(USAGE);
    return 0;
  }
  const catalog = loadCatalog(process.cwd());
  if (catalog.errors.length > 0) {
    console.error(
      `[${NAME}] FAIL: invalid bugs, so none were run\n${catalog.errors.map((error) => `  - ${error}`).join("\n")}`,
    );
    return 1;
  }
  const bugs = selectBugs(catalog.bugs, options.only);
  if (bugs.length === 0) {
    console.log(`[${NAME}] ok — no bugs in ${CATALOG}/ yet.`);
    return 0;
  }
  if (options.dryRun) {
    console.log(`[${NAME}] ok — ${plural(bugs.length, "bug")} can be applied. No tests were run.`);
    return 0;
  }
  return runBugs(bugs, options);
}

await runCheck(NAME, import.meta.url, main);
