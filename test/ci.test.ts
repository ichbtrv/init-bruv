import { describe, expect, it } from "vitest";
import { parse } from "yaml";
import { ciVars, detectCi } from "../src/domain/planning/ci.ts";
import { render } from "../src/domain/planning/template-files.ts";
import { templates } from "../src/infrastructure/filesystem/templates.ts";

const detect = (files: Record<string, string>) => detectCi((path) => files[path]);

function workflow(
  files: Record<string, string>,
  settings: Partial<Parameters<typeof ciVars>[1]> = {},
) {
  const project = detect(files);
  const ciCommands = project.suggested.map(({ command }) => command);
  const { on, jobs } = parse(
    render(
      templates.ciWorkflow.body,
      ciVars(project, { protected: ["main"], docsChecks: [], ciCommands, ...settings }),
    ),
  );
  const steps = jobs.test.steps as {
    uses?: string;
    run?: string;
    with?: Record<string, unknown>;
  }[];
  return {
    on,
    matrix: jobs.test.strategy?.matrix,
    steps,
    ran: steps.map((step) => step.run ?? step.uses!.replace(/@.*/, "")),
  };
}

const CHECKS = "sh .githooks/run-checks --all";
const scripts = (names: string[], more = {}) =>
  JSON.stringify({ scripts: Object.fromEntries(names.map((name) => [name, "x"])), ...more });

describe("CI workflow", () => {
  it.each([
    [
      "pnpm",
      {
        "package.json": scripts(["test", "build", "dev"], { packageManager: "pnpm@10.1.0" }),
        "pnpm-lock.yaml": "",
      },
      [
        "pnpm/action-setup",
        "actions/setup-node",
        "pnpm install --frozen-lockfile",
        "pnpm run build",
        "pnpm run test",
      ],
    ],
    [
      "npm without a lockfile",
      {
        "package.json": JSON.stringify({
          scripts: { test: 'echo "Error: no test specified" && exit 1', lint: "x" },
        }),
      },
      ["actions/setup-node", "npm install", "npm run lint"],
    ],
    [
      "classic yarn",
      { "package.json": scripts(["test"]), "yarn.lock": "" },
      ["actions/setup-node", "yarn install --frozen-lockfile", "yarn run test"],
    ],
    [
      "modern yarn",
      { "package.json": scripts([]), "yarn.lock": "", ".yarnrc.yml": "" },
      ["corepack enable", "actions/setup-node", "yarn install --immutable"],
    ],
    [
      "bun",
      { "package.json": scripts(["test"]), "bun.lock": "" },
      ["oven-sh/setup-bun", "actions/setup-node", "bun install --frozen-lockfile", "bun run test"],
    ],
    [
      "Go with a Makefile",
      { "go.mod": "", Makefile: "CC := gcc\ntest: build\n\tgo test ./...\nlint:\n\tvet\n" },
      ["actions/setup-go", "make lint", "make test"],
    ],
    ["Go", { "go.mod": "" }, ["actions/setup-go", "go vet ./...", "go test ./..."]],
    [
      "Rust with a justfile",
      {
        "Cargo.toml": "",
        justfile: "test filter:\n  cargo test {{filter}}\n@lint:\n  cargo clippy\n",
      },
      ["extractions/setup-just", "just lint", "cargo test"],
    ],
    [
      "Python with uv",
      { "pyproject.toml": 'dev = ["pytest", "ruff"]', "uv.lock": "" },
      ["astral-sh/setup-uv", "uv sync --locked", "uv run ruff check", "uv run pytest"],
    ],
    ["a project it knows nothing about", {}, []],
  ])("installs, runs the project's own commands, then the checks: %s", (_, files, steps) => {
    const { ran, matrix } = workflow(files as Record<string, string>);
    expect(ran).toEqual(["actions/checkout", ...steps, CHECKS]);
    expect(matrix).toEqual("package.json" in files ? { node: [22, 24] } : undefined);
  });

  it("gives pnpm a version only when the project doesn't pin one", () => {
    const version = (more: object) =>
      workflow({ "package.json": scripts([], more), "pnpm-lock.yaml": "" }).steps[1]?.with;
    expect(version({ packageManager: "pnpm@10.1.0" })).toBeUndefined();
    expect(version({})).toEqual({ version: "latest" });
  });

  it("keeps commands and branches intact in YAML, and fetches history only for the docs budget", () => {
    const odd = 'echo "a: b" # not a comment';
    const { ran, on, steps } = workflow(
      {},
      { ciCommands: [odd, "true"], protected: ["main", "release/*", "*"], docsChecks: ["budget"] },
    );
    expect(ran).toEqual(["actions/checkout", odd, "true", CHECKS]);
    expect(on.push.branches).toEqual(["main", "release/*", "*"]);
    expect(steps[0]?.with).toEqual({ "persist-credentials": false, "fetch-depth": 0 });
    expect(workflow({}).steps[0]?.with).toEqual({ "persist-credentials": false });
  });
});
