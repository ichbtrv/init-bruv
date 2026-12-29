export const HOOKS_VERSION = 11;
export const HOOKS_DIR = ".githooks";
export const REFS_DIR = ".references";
export const REFS_README = `${REFS_DIR}/README.md`;
export const HOOK_NAMES = ["pre-commit", "commit-msg", "pre-push"] as const;
export type HookName = (typeof HOOK_NAMES)[number];
/** What pre-commit and CI run, through `run-checks`. */
export const CHECKS = ["check-secrets"];
export const RUN_CHECKS = `${HOOKS_DIR}/run-checks`;
export const DOC_SIZE_SCRIPT = `${HOOKS_DIR}/check-doc-size.mjs`;
export const PRE_PUSH = `${HOOKS_DIR}/pre-push`;
export const DOCS_SCRIPT = `${HOOKS_DIR}/check-docs.mjs`;
export const ARCHITECTURE_RULES_PATH = "docs/architecture-rules";
export const SAFETY_README_PATH = "regressions/README.md";
export const RELEASE_WORKFLOW_PATH = ".github/workflows/release.yml";
export const RELEASE_SCRIPT_PATH = ".github/scripts/release.mjs";
type CheckSettings = Pick<HookSettings, "docsChecks" | "architectureChecks" | "regressionTests">;
/** Each Node script, and the settings that give it a job. `run-checks` decides which of them to run. */
const NODE_SCRIPTS: Record<string, (settings: CheckSettings) => boolean> = {
  "check-lib.mjs": ({ docsChecks, architectureChecks, regressionTests }) =>
    docsChecks.length > 0 || architectureChecks || regressionTests,
  "check-docs.mjs": ({ docsChecks }) =>
    docsChecks.some((check) => check === "frontmatter" || check === "links" || check === "orphans"),
  "check-doc-size.mjs": ({ docsChecks }) => docsChecks.includes("size"),
  "check-doc-samples.mjs": ({ docsChecks }) => docsChecks.includes("samples"),
  "check-docs-budget.mjs": ({ docsChecks }) => docsChecks.includes("budget"),
  "check-imports.mjs": ({ docsChecks, architectureChecks }) =>
    docsChecks.includes("samples") || architectureChecks,
  "check-architecture.mjs": ({ architectureChecks }) => architectureChecks,
  "check-safety.mjs": ({ regressionTests }) => regressionTests,
  "check-safety-worker.mjs": ({ regressionTests }) => regressionTests,
  "check-safety-inject.mjs": ({ regressionTests }) => regressionTests,
};
/** Every managed file in HOOKS_DIR. */
export const MANAGED_SCRIPTS = [
  ...HOOK_NAMES,
  "run-checks",
  ...CHECKS,
  ...Object.keys(NODE_SCRIPTS),
];
export const DEFAULT_PROTECTED = ["main", "master"];

export const COMMIT_TYPES = [
  "feat",
  "fix",
  "docs",
  "refactor",
  "perf",
  "test",
  "build",
  "ci",
  "chore",
  "revert",
];
export const MAX_SUBJECT = 72;
export const SETUP_BRANCH = "chore/init-bruv";
export const INIT_COMMIT_MESSAGE = "chore: initialize agent docs and git rules";
const INIT_DOCS_SKIP = "Docs-Skip: first setup creates the project docs";

// Both patterns are POSIX ERE and valid JS regex: the commit-msg hook runs them with `grep -E`.
export const COMMIT_PATTERN = `^(${COMMIT_TYPES.join("|")})(\\([^()]+\\))?!?: [^[:space:]].*$`;
export const COMMIT_EXEMPT_PATTERN = `^(Merge |Revert "|fixup! |squash! )`;

// POSIX ERE, run by `git grep -E`. A pattern must not match its own source, or check-secrets reports itself.
export const SECRET_PATTERNS = [
  { kind: "private key", pattern: "BEGIN [A-Z ]*PRIVATE KEY" },
  { kind: "AWS access key", pattern: "AKIA[0-9A-Z]{16}" },
  { kind: "GitHub token", pattern: "gh[pousr]_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{40,}" },
  { kind: "npm token", pattern: "npm_[A-Za-z0-9]{36}" },
  // The leading boundary keeps kebab-case names such as `task-list-item-with-a-long-name` out.
  { kind: "API key", pattern: "(^|[^A-Za-z0-9])sk-(ant-|proj-)?[A-Za-z0-9_-]{24,}" },
  { kind: "Slack token", pattern: "xox[abpr]-[A-Za-z0-9-]{10,}" },
];
export const DOCS_CHECKS = [
  "frontmatter",
  "size",
  "links",
  "orphans",
  "samples",
  "budget",
] as const;
export type DocsCheck = (typeof DOCS_CHECKS)[number];
export const DEFAULT_DOCS_MAX_BYTES = 20_000;
/** Commit types that shouldn't grow the docs. */
const BUDGET_TYPES = ["fix", "refactor", "perf", "test", "build", "ci", "chore"];

const SECRET_ALLOW_PATTERN = "secrets-ok:[[:space:]]*[A-Za-z0-9]";

export function checkCommitHeader(header: string) {
  if (new RegExp(COMMIT_EXEMPT_PATTERN).test(header)) return { ok: true } as const;
  if (!toJsRegExp(COMMIT_PATTERN).test(header)) return { ok: false, reason: "format" } as const;
  const subject = header.slice(header.indexOf(": ") + 2);
  if ([...subject].length > MAX_SUBJECT) return { ok: false, reason: "length" } as const;
  return { ok: true } as const;
}

export function commitMessageProblem(message: string) {
  const [header = ""] = message.split("\n");
  const checked = checkCommitHeader(header);
  if (checked.ok) return undefined;
  return checked.reason === "length"
    ? `the subject is over ${MAX_SUBJECT} characters: "${header}"`
    : `not a conventional commit title: "${header}". Expected type(scope)!: subject, where scope and ! are optional and type is one of: ${COMMIT_TYPES.join(", ")}`;
}

function toJsRegExp(ere: string) {
  return new RegExp(ere.replaceAll("[:space:]", "\\s"));
}

export type HookSettings = {
  protected: string[];
  docsChecks: DocsCheck[];
  docsMaxBytes: number;
  architectureChecks: boolean;
  regressionTests: boolean;
  pushChecks: boolean;
  ciCommands: string[];
};

/** Whether a managed script has a job under these settings. One that doesn't isn't written, but stays up to date once it exists. */
export function isScriptNeeded(path: string, settings: CheckSettings) {
  return NODE_SCRIPTS[path.slice(HOOKS_DIR.length + 1)]?.(settings) ?? true;
}

const escapeDoubleQuoted = (text: string) => text.replace(/[$`"\\]/g, "\\$&");
const unescapeDoubleQuoted = (text: string) => text.replace(/\\([$`"\\])/g, "$1");

export function hookVars({
  protected: protectedBranches,
  docsChecks,
  docsMaxBytes,
  architectureChecks,
  regressionTests,
  pushChecks,
  ciCommands,
}: HookSettings) {
  return {
    version: String(HOOKS_VERSION),
    protected: escapeDoubleQuoted(protectedBranches.join(" ")),
    pattern: COMMIT_PATTERN,
    exempt: COMMIT_EXEMPT_PATTERN,
    maxSubject: String(MAX_SUBJECT),
    types: COMMIT_TYPES.join(" "),
    checks: CHECKS.join(" "),
    docsChecks: DOCS_CHECKS.filter((check) => docsChecks.includes(check)).join(" "),
    docsMaxBytes: String(docsMaxBytes),
    architectureChecks: architectureChecks ? "on" : "",
    regressionTests: regressionTests ? "on" : "",
    pushChecks: pushChecks ? "on" : "",
    pushCommands: pushChecks
      ? ciCommands.map((command) => `run "${escapeDoubleQuoted(command)}"`).join("\n")
      : "",
    budgetTypes: BUDGET_TYPES.join(" "),
    allow: SECRET_ALLOW_PATTERN,
    scans: SECRET_PATTERNS.map(({ kind, pattern }) => `scan '${kind}' '${pattern}'`).join("\n"),
  };
}

export function hookVersion(hook: string) {
  const match = hook.match(/^(?:#|\/\/) managed by (?:init-bruv|ichbtrv-init) v(\d+)/m);
  return match ? Number(match[1]) : undefined;
}

export function bakedProtected(hook: string) {
  const value = hook.match(/^PROTECTED="((?:[^"\\]|\\.)*)"$/m)?.[1] ?? "";
  const branches = unescapeDoubleQuoted(value)
    .split(/[ \t\n]+/)
    .filter(Boolean);
  return branches.length ? branches : undefined;
}

/** The docs checks `run-checks` runs, or undefined when it predates them. */
export function bakedDocsChecks(runChecks: string) {
  const names = runChecks.match(/^DOCS_CHECKS="([^"]*)"$/m)?.[1]?.split(" ");
  return names && DOCS_CHECKS.filter((check) => names.includes(check));
}

export function bakedSwitch(
  script: string,
  name: "ARCHITECTURE_CHECKS" | "SAFETY_TESTS" | "PUSH_CHECKS",
) {
  const value = script.match(new RegExp(`^${name}="([^"]*)"$`, "m"))?.[1];
  return value === undefined ? undefined : value !== "";
}

export function bakedPushCommands(prePush: string) {
  if (!bakedSwitch(prePush, "PUSH_CHECKS")) return undefined;
  return [...prePush.matchAll(/^run "((?:[^"\\]|\\.)*)"$/gm)].map(([, command = ""]) =>
    unescapeDoubleQuoted(command),
  );
}

export function bakedDocsMaxBytes(script: string) {
  const match = script.match(/^const MAX_BYTES = Number\("(\d+)"\);$/m);
  return match ? Number(match[1]) : undefined;
}

export const isDocsCheck = (name: unknown): name is DocsCheck =>
  (DOCS_CHECKS as readonly unknown[]).includes(name);

/** Splits a comma-separated list, where "none" is an empty one. Undefined when it names anything unknown. */
export function parseChoices<T extends string>(
  list: string,
  isChoice: (name: string) => name is T,
) {
  const names = list
    .split(",")
    .map((name) => name.trim())
    .filter(Boolean);
  if (names.length === 1 && names[0] === "none") return [];
  return names.every(isChoice) ? names : undefined;
}

/** Splits a comma-separated list of docs checks, where "none" is an empty one. */
export function parseDocsChecks(list: string): { checks: DocsCheck[] } | { error: string } {
  const checks = parseChoices(list, isDocsCheck);
  return checks ? { checks } : { error: `Docs checks are: ${DOCS_CHECKS.join(", ")}, or none.` };
}

export function isOurHooksPath(hooksPath: string) {
  return hooksPath.replace(/^\.\//, "").replace(/\/$/, "") === HOOKS_DIR;
}

/** What to do about a file of the developer's own at a managed script's path. */
export function foreignScriptHelp(path: string) {
  return path === `${HOOKS_DIR}/pre-commit`
    ? `${path} is your own, so it was left alone. To run the checks too, add this to it: sh ${RUN_CHECKS} || exit 1`
    : `${path} is your own, so it was left alone. Move it elsewhere and re-run init to get the managed one.`;
}

export const shellQuote = (path: string) =>
  /^[\w@%+=:,./-]+$/.test(path) ? path : `'${path.replaceAll("'", "'\\''")}'`;
export const literalPath = (path: string) => (/[*?[\\]|^:/.test(path) ? `:(literal)${path}` : path);
export const shellPaths = (paths: string[]) =>
  paths.map((path) => shellQuote(literalPath(path))).join(" ");

export type SetupCommit = {
  paths: string[];
  deleted: string[];
  message: string;
  docsChecks: DocsCheck[];
};

export const setupCommitParagraphs = ({
  message,
  docsChecks,
}: Pick<SetupCommit, "message" | "docsChecks">) => [
  message,
  ...(docsChecks.includes("budget") ? [INIT_DOCS_SKIP] : []),
];

export function commitCommand({ paths, deleted, ...commit }: SetupCommit) {
  const add = paths.length ? `git add -- ${shellPaths(paths)} && ` : "";
  const message = setupCommitParagraphs(commit)
    .map((paragraph) => `-m ${shellQuote(paragraph)}`)
    .join(" ");
  return `${add}git commit ${message} -- ${shellPaths([...paths, ...deleted])}`;
}

const callOurHook = (name: HookName, args: string, onFailure = "exit 1") =>
  `[ ! -e ${HOOKS_DIR}/${name} ] || ${HOOKS_DIR}/${name} ${args} || ${onFailure}`;

const CHAINING_LINES: Record<HookName, string[]> = {
  "pre-commit": [callOurHook("pre-commit", '"$@"')],
  "commit-msg": [callOurHook("commit-msg", '"$1"')],
  "pre-push": [
    'refs=$(mktemp) && cat >"$refs" || exit 1',
    callOurHook("pre-push", '"$@" <"$refs"', '{ rm -f "$refs"; exit 1; }'),
    'exec <"$refs"; rm -f "$refs"',
  ],
};

/** The lines that call the managed hooks from the developer's own hooks in another folder. */
export function chainingHelp(hooksDir: string, names: readonly HookName[] = HOOK_NAMES) {
  return [
    "To run the init-bruv hooks too, add these lines right below the first line of each hook:",
    ...names.flatMap((name) => [
      `  ${hooksDir}/${name}`,
      ...CHAINING_LINES[name].map((line) => `    ${line}`),
    ]),
    "If a hook doesn't exist yet, create it with #!/bin/sh as its first line, and run chmod +x on it.",
    "The lines are for shell scripts. In another language, run the same .githooks script with the same arguments and input, and stop if it fails.",
  ];
}

export function callsOurHook(hook: string, name: HookName) {
  return hook
    .split("\n")
    .some((line) => !/^\s*#/.test(line) && line.includes(`${HOOKS_DIR}/${name}`));
}
