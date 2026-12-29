import { existsSync, readFileSync, readlinkSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";
import { projectLayer } from "../src/domain/config/config.ts";
import { defaultAnswers } from "../src/domain/planning/inputs.ts";
import { type OperationOf, plan } from "../src/domain/planning/plan.ts";
import { readConfigFiles } from "../src/infrastructure/filesystem/config-files.ts";
import { isExecutable } from "../src/infrastructure/filesystem/project-files.ts";
import { readRepoState } from "../src/infrastructure/filesystem/repo-state.ts";
import { isLink } from "../src/infrastructure/filesystem/safe-files.ts";
import { templates } from "../src/infrastructure/filesystem/templates.ts";
import { run } from "./helpers.ts";

const root = join(import.meta.dirname, "..");

const DIFFERS_ON_PURPOSE: Record<string, string> = {
  "AGENTS.md": "filled in for this repo",
  "README.md": "filled in for this repo",
  "docs/PROJECT.md": "filled in for this repo",
  "docs/internals/00_glossary.md": "filled in for this repo",
  "docs/internals/01_architecture.md": "filled in for this repo",
  "docs/internals/02_testing.md": "filled in for this repo",
  "docs/internals/03_scripts.md": "filled in for this repo",
  "docs/internals/adr/README.md": "lists this repo's own records",
  "docs/operations/00_development.md": "filled in for this repo",
  "docs/user/README.md": "filled in for this repo",
  "docs/docs-map": "maps this repo's own code",
  "docs/architecture-rules": "holds this repo's own layers",
  ".gitignore": "ignores what this repo's own tools leave behind",
};

type Written = OperationOf<"create"> | OperationOf<"link">;

function filesInitWouldWrite() {
  const project = projectLayer(readConfigFiles(root));
  const state = {
    ...readRepoState(root, { askGithub: false }),
    ciWorkflow: undefined,
    existing: new Set<string>(),
    githubTemplates: {},
  };
  const { ops } = plan(
    state,
    defaultAnswers(state, {}, false, { references: [], ...project }, project),
    { interactive: false, templates },
  );
  return ops.filter((op): op is Written => op.kind === "create" || op.kind === "link");
}

function isSameHere(op: Written) {
  const file = join(root, op.path);
  if (op.kind === "link") return isLink(file) && readlinkSync(file) === op.target;
  return (
    existsSync(file) &&
    readFileSync(file, "utf8") === op.content &&
    (!op.executable || isExecutable(file))
  );
}

const written = filesInitWouldWrite();

it("this repo's copies match what init would write from the templates", () => {
  const stale = written
    .filter((op) => !(op.path in DIFFERS_ON_PURPOSE) && !isSameHere(op))
    .map(({ path }) => path);
  expect(
    stale,
    "templates/ is the source. Move any change you made only in these copies there, delete the copies, then run: pnpm build && node dist/cli.js --yes",
  ).toEqual([]);
});

it("every file listed as different on purpose still is", () => {
  const different = written
    .filter((op) => existsSync(join(root, op.path)) && !isSameHere(op))
    .map(({ path }) => path);
  expect(different).toEqual(expect.arrayContaining(Object.keys(DIFFERS_ON_PURPOSE)));
});

it("this repo has no hook, skill or GitHub file without a template", () => {
  const tracked = run(root, "git", ["ls-files", "--", ".githooks", ".agents", ".claude", ".github"])
    .out.split("\n")
    .filter(Boolean);
  const paths = new Set(written.map(({ path }) => path));
  expect(tracked).toContain(".githooks/pre-commit");
  expect(
    tracked.filter((path) => !paths.has(path)),
    "init wouldn't write these. Delete them, or turn them on in .init-bruv.yaml",
  ).toEqual([]);
});
