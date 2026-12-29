import { parse, stringify } from "yaml";
import { RUN_CHECKS } from "../rules/rules.ts";
import { scriptCall, shellCommands } from "./commands.ts";

export const CI_WORKFLOW_PATH = ".github/workflows/ci.yml";

type PackageManager = "pnpm" | "npm" | "yarn" | "bun";
type NodeSetup = {
  manager: PackageManager;
  hasLockfile: boolean;
  isPinned: boolean;
  isYarnClassic: boolean;
};

/** What the target project declares that decides how its CI is set up. */
export type CiProject = {
  suggested: { command: string; source: string }[];
  node: NodeSetup | undefined;
  go: boolean;
  uv: boolean;
};

/** Reads a file of the project by path, or undefined when there is none. */
type ReadFile = (path: string) => string | undefined;

const ACTIONS = {
  checkout: "actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1 # v7.0.1",
  node: "actions/setup-node@8fccf151e3ba8038c300f83b40c8fd1e94f9c5ce # v7.2.0",
  pnpm: "pnpm/action-setup@73e46992e05b19abd31f2f3c20e0e7370d762115 # v6.1.1",
  bun: "oven-sh/setup-bun@0c5077e51419868618aeaa5fe8019c62421857d6 # v2.2.0",
  go: "actions/setup-go@d8cbb8045d7f43706b9177cceb36c1f91a6644d5 # v7.1.0",
  uv: "astral-sh/setup-uv@36300bab3f61b84e19f32b6bd26b7897f3c7e951 # v10.4.2",
  just: "extractions/setup-just@53165ef7e734c5c07cb06b3c8e7b647c5aa16db3 # v4",
};
// Tests often need the build, so it goes before them.
const SCRIPT_NAMES = ["check", "lint", "typecheck", "build", "test"];
const LOCKFILES: readonly [string, PackageManager][] = [
  ["pnpm-lock.yaml", "pnpm"],
  ["yarn.lock", "yarn"],
  ["bun.lock", "bun"],
  ["bun.lockb", "bun"],
  ["package-lock.json", "npm"],
];

export function detectCi(read: ReadFile): CiProject {
  const manifest = parseManifest(read("package.json"));
  const node = manifest && detectNode(read, manifest.packageManager);
  const just = targets(read("justfile"));
  const make = targets(read("Makefile"));
  const suggested = SCRIPT_NAMES.flatMap((name) => {
    if (node && isRealScript(manifest.scripts[name]))
      return [{ command: `${node.manager} run ${name}`, source: "package.json" }];
    if (just.has(name)) return [{ command: `just ${name}`, source: "justfile" }];
    if (make.has(name)) return [{ command: `make ${name}`, source: "Makefile" }];
    return [];
  });

  const go = read("go.mod") !== undefined;
  const uv = read("uv.lock") !== undefined;
  // A test target in a Makefile or justfile most likely runs these already.
  if (!just.has("test") && !make.has("test")) {
    const pyproject = read("pyproject.toml") ?? "";
    if (read("Cargo.toml") !== undefined)
      suggested.push({ command: "cargo test", source: "Cargo.toml" });
    if (go)
      suggested.push(
        { command: "go vet ./...", source: "go.mod" },
        { command: "go test ./...", source: "go.mod" },
      );
    if (uv && pyproject.includes("ruff"))
      suggested.push({ command: "uv run ruff check", source: "pyproject.toml" });
    if (uv && pyproject.includes("pytest"))
      suggested.push({ command: "uv run pytest", source: "pyproject.toml" });
  }
  return { suggested, node, go, uv };
}

function detectNode(read: ReadFile, packageManager: string | undefined): NodeSetup {
  const [, pinned, major] = packageManager?.match(/^(pnpm|npm|yarn|bun)@(\d+)/) ?? [];
  const locked = LOCKFILES.filter(([file]) => read(file) !== undefined).map(
    ([, manager]) => manager,
  );
  const manager = (pinned as PackageManager | undefined) ?? locked[0] ?? "npm";
  return {
    manager,
    hasLockfile: locked.includes(manager),
    isPinned: pinned !== undefined,
    isYarnClassic:
      manager === "yarn" &&
      (major === undefined ? read(".yarnrc.yml") === undefined : major === "1"),
  };
}

export function parseManifest(text: string | undefined) {
  if (text === undefined) return undefined;
  try {
    const { scripts, packageManager, ...fields } = JSON.parse(text) as Record<string, unknown>;
    return {
      scripts: (typeof scripts === "object" && scripts !== null ? scripts : {}) as Record<
        string,
        unknown
      >,
      packageManager: typeof packageManager === "string" ? packageManager : undefined,
      dependencies: [
        "dependencies",
        "devDependencies",
        "optionalDependencies",
        "peerDependencies",
      ].flatMap((field) => Object.keys(fields[field] ?? {})),
    };
  } catch {
    return undefined;
  }
}

/** `npm init` writes a test script that always fails. */
const isRealScript = (script: unknown) =>
  typeof script === "string" && !script.includes("no test specified");

/** Targets that need no arguments. */
function targets(text = "") {
  return new Set([...text.matchAll(/^@?([A-Za-z0-9_-]+)[ \t]*:(?!=)/gm)].map(([, name]) => name));
}

/** Splits a comma-separated list of commands, where "none" is an empty one. */
export function parseCommands(list: string) {
  const commands = list
    .split(",")
    .map((command) => command.trim())
    .filter(Boolean);
  return commands.length === 1 && commands[0] === "none" ? [] : commands;
}

type CiSettings = { protected: string[]; ciCommands: string[]; docsChecks: readonly string[] };

export function ciVars(
  { node, go, uv }: CiProject,
  { protected: branches, ciCommands, docsChecks }: CiSettings,
) {
  const checkout = {
    "persist-credentials": false,
    ...(docsChecks.includes("budget") && { "fetch-depth": 0 }),
  };
  const steps = [
    uses(ACTIONS.checkout, checkout),
    ...(node ? nodeSteps(node) : []),
    ...(go ? [uses(ACTIONS.go, { "go-version-file": "go.mod" })] : []),
    ...(uv ? [uses(ACTIONS.uv), run("uv sync --locked")] : []),
    ...(ciCommands.some((command) => /^just\s/.test(command)) ? [uses(ACTIONS.just)] : []),
    ...ciCommands.map(run),
    run(`sh ${RUN_CHECKS} --all`),
  ];
  return {
    branches: yamlBranches(branches),
    matrix: node
      ? "\n    strategy:\n      fail-fast: false\n      matrix:\n        node: [22, 24]"
      : "",
    steps: steps.join("\n"),
  };
}

/** Branches as the items of a YAML list in brackets. */
export const yamlBranches = (branches: readonly string[]) =>
  branches
    .map((branch) => (/^[A-Za-z][\w./-]*$/.test(branch) ? branch : JSON.stringify(branch)))
    .join(", ");

function nodeSteps({ manager, hasLockfile, isPinned, isYarnClassic }: NodeSetup) {
  const frozen = {
    pnpm: "pnpm install --frozen-lockfile",
    npm: "npm ci",
    yarn: isYarnClassic ? "yarn install --frozen-lockfile" : "yarn install --immutable",
    bun: "bun install --frozen-lockfile",
  };
  return [
    ...(manager === "pnpm" ? [uses(ACTIONS.pnpm, isPinned ? {} : { version: "latest" })] : []),
    ...(manager === "bun" ? [uses(ACTIONS.bun)] : []),
    // setup-node asks yarn where its cache is, so the right yarn has to be there first.
    ...(manager === "yarn" && !isYarnClassic ? [run("corepack enable")] : []),
    uses(ACTIONS.node, {
      "node-version": "${{ matrix.node }}",
      ...(hasLockfile && manager !== "bun" && { cache: manager }),
    }),
    run(hasLockfile ? frozen[manager] : `${manager} install`),
  ];
}

function uses(action: string, inputs: Record<string, string | number | boolean> = {}) {
  const lines = Object.entries(inputs).map(([key, value]) => `          ${key}: ${value}`);
  return [`      - uses: ${action}`, ...(lines.length ? ["        with:", ...lines] : [])].join(
    "\n",
  );
}

const run = (command: string) => `      - run: ${stringify(command, { lineWidth: 0 }).trim()}`;

type Step = {
  run?: unknown;
  uses?: unknown;
  with?: { repository?: unknown; path?: unknown };
  "working-directory"?: unknown;
};
type Workflow = {
  defaults?: unknown;
  jobs?: Record<string, { defaults?: unknown; steps?: Step[] } | null>;
} | null;

export function missingScripts(workflow: string, packageJson: string | undefined) {
  const manifest = parseManifest(packageJson);
  if (!manifest) return [];
  let parsed: Workflow;
  try {
    parsed = parse(workflow) as Workflow;
  } catch {
    return [];
  }
  const jobs = parsed?.defaults
    ? []
    : Object.values(parsed?.jobs ?? {}).filter((job) => !job?.defaults);
  const names = jobs
    .map((job) => (Array.isArray(job?.steps) ? job.steps : []))
    .filter(checksOutThisRepoAtRoot)
    .flat()
    .flatMap((step) =>
      typeof step?.run === "string" && !step["working-directory"] && !/\bcd\s/.test(step.run)
        ? shellCommands(step.run)
        : [],
    )
    .flatMap((command) => scriptCall(command) ?? [])
    .filter(({ mustBeScript }) => mustBeScript)
    .map(({ name }) => name);
  return [...new Set(names)].filter((name) => !(name in manifest.scripts));
}

function checksOutThisRepoAtRoot(steps: Step[]) {
  const checkouts = steps.filter(
    (step) => typeof step?.uses === "string" && step.uses.startsWith("actions/checkout@"),
  );
  return !checkouts.length || checkouts.some((step) => !step.with?.repository && !step.with?.path);
}
