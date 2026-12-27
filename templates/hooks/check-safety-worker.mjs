#!/usr/bin/env node
// managed by init-bruv v{{version}} — do not edit
/**
 * Runs the tests check-safety.mjs asks for and writes what each one did as
 * JSON. It is a process of its own so that a bug which never ends can be
 * stopped, and nothing one bug changed reaches the next.
 */
import { writeFileSync } from "node:fs";
import path from "node:path";
import { stripVTControlCharacters } from "node:util";

const relativePath = (file) => path.relative(process.cwd(), file).split(path.sep).join("/");
const firstLine = (error) =>
  stripVTControlCharacters(String(error?.message ?? error))
    .split("\n", 1)[0]
    .trim();

/** Vitest 5 joins the names of a test and its `describe` blocks with " > ", and earlier versions with a space. */
const toPattern = (filter) =>
  filter
    .replaceAll(" > ", " ")
    .replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
    .replaceAll(" ", "(?: > | )");

async function loadVitest() {
  try {
    return await import("vitest/node");
  } catch {
    throw new Error("needs Vitest, installed in this project");
  }
}

function readReport(vitest) {
  const modules = vitest.state.getTestModules();
  const tests = modules.flatMap((module) =>
    [...module.children.allTests()].map((test) => {
      const { state, errors } = test.result();
      return {
        file: relativePath(module.moduleId),
        name: test.fullName.replaceAll(" > ", " "),
        status: state === "passed" || state === "failed" ? state : "skipped",
        message: errors?.length ? firstLine(errors[0]) : "",
      };
    }),
  );
  const errors = [
    ...modules.flatMap((module) =>
      module
        .errors()
        .map((error) => ({ file: relativePath(module.moduleId), message: firstLine(error) })),
    ),
    ...vitest.state.getUnhandledErrors().map((error) => ({ message: firstLine(error) })),
  ];
  return { tests, errors, fileParallelism: vitest.config.fileParallelism !== false };
}

async function main({ tests, filters, output, singleWorker }) {
  const { startVitest } = await loadVitest();
  const options = {
    watch: false,
    reporters: [{}],
    coverage: { enabled: false },
    // Vitest's cache on disk can't tell one bug from the next, and must never keep broken code.
    fsModuleCache: false,
    passWithNoTests: true,
    testNamePattern: filters.map(toPattern).join("|"),
    ...(singleWorker && { maxWorkers: 1 }),
  };
  // The leading mode is deprecated in Vitest 5, but it is the only form earlier versions accept.
  const vitest = await startVitest("test", tests, options);
  writeFileSync(output, JSON.stringify(readReport(vitest)));
}

try {
  await main(JSON.parse(process.env.INIT_BRUV_SAFETY_RUN));
  process.exit(0);
} catch (error) {
  console.error(firstLine(error));
  process.exit(1);
}
