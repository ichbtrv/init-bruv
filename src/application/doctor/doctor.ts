import { dirname, join, resolve } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { parseRules } from "../../../templates/hooks/check-architecture.mjs";
import { validateDocSizes } from "../../../templates/hooks/check-doc-size.mjs";
import { prose, relativeLinks, validateDocs } from "../../../templates/hooks/check-docs.mjs";
import { globToRegExp } from "../../../templates/hooks/check-lib.mjs";
import {
  type ConfigError,
  type ConfigFile,
  formatConfigError,
  loadConfig,
  projectLayer,
} from "../../domain/config/config.ts";
import { missingScripts } from "../../domain/planning/ci.ts";
import { PR_TITLE_WORKFLOW_PATH } from "../../domain/planning/github-files.ts";
import type { RepoState } from "../../domain/planning/repo-state.ts";
import { skillSources } from "../../domain/planning/skills.ts";
import { render } from "../../domain/planning/template-files.ts";
import { DOCS_MAP_PATH, parseDocsMap } from "../../domain/rules/docs-map.ts";
import {
  ARCHITECTURE_RULES_PATH,
  chainingHelp,
  COMMIT_PATTERN,
  DEFAULT_DOCS_MAX_BYTES,
  DEFAULT_PROTECTED,
  DOCS_CHECKS,
  HOOK_NAMES,
  HOOKS_DIR,
  HOOKS_VERSION,
  hookVars,
  hookVersion,
  isOurHooksPath,
  isScriptNeeded,
  MANAGED_SCRIPTS,
  MAX_SUBJECT,
  RUN_CHECKS,
} from "../../domain/rules/rules.ts";
import { readConfigFiles } from "../../infrastructure/filesystem/config-files.ts";
import { readManagedChecks } from "../../infrastructure/filesystem/managed-hooks.ts";
import {
  isExecutable,
  markdownDocs,
  pathExists,
  readIfExists,
  readOrEmpty,
  readRegressions,
  readText,
  readWorkflows,
} from "../../infrastructure/filesystem/project-files.ts";
import { runShellScript } from "../../infrastructure/filesystem/shell.ts";
import { skillDocs } from "../../infrastructure/filesystem/skill-files.ts";
import { templates } from "../../infrastructure/filesystem/templates.ts";
import { isGitRepoAt, projectFiles } from "../../infrastructure/git/git.ts";
import {
  hooksNotCallingOurs,
  readDefaultHooks,
  readHooksPath,
} from "../../infrastructure/git/hooks.ts";
import { referenceNotes } from "../references/references.ts";
import { skillNotes } from "../skills/skills.ts";
import { driftNotes } from "./drift.ts";

export type Check = { ok: boolean; label: string; fix?: string; details?: string[] };

/** `todos` is undefined when the docs weren't read. */
export type DoctorReport = { checks: Check[]; todos: number | undefined; notes: string[] };

export function doctor(root: string, env: NodeJS.ProcessEnv = process.env): DoctorReport {
  if (!isGitRepoAt(root)) {
    return {
      checks: [{ ok: false, label: "Not a git repository", fix: "init-bruv init --git-init" }],
      todos: undefined,
      notes: [],
    };
  }
  const docs = markdownDocs(root).map((file) => ({ file, text: readText(join(root, file)) }));
  const files = readConfigFiles(root, env);
  const { config, errors } = loadConfig(files);
  const hooks = { hooksPath: readHooksPath(root), defaultHooks: readDefaultHooks(root) };
  return {
    checks: [
      checkFiles(root),
      checkHooksPath(root, hooks),
      checkHooks(root, files),
      checkLinks(root, docs),
      checkDocsMap(root),
      ...checkArchitectureRules(root),
      ...checkRegressions(root),
      ...checkWorkflows(root),
      checkRootGlossary(root),
      checkConfig(errors),
    ],
    todos: docs.reduce((n, { text }) => n + countTodos(text), 0),
    notes: [
      ...referenceNotes(root, config, env),
      ...projectPathNotes(files),
      ...skillNotes(root, projectLayer(files).skills),
      ...secretNotes(root, env),
      ...docsNotes(root, docs),
      ...driftNotes(root, { docs, skills: skillDocs(root), files: projectFiles(root) }, env),
      ...ciNotes(root),
      ...prTitleNotes(root),
      ...unusedHooksNotes(hooks),
      ...prepareNotes(root, hooks),
    ],
  };
}

function checkConfig(errors: ConfigError[]): Check {
  return errors.length
    ? {
        ok: false,
        label: "Config files have errors",
        fix: "Fix each config error",
        details: errors.map(formatConfigError),
      }
    : { ok: true, label: "Config is valid" };
}

function projectPathNotes(files: ConfigFile[]) {
  const file = files.find(({ scope }) => scope === "project")?.file;
  const { references = [], skills } = projectLayer(files);
  return [...references, ...skillSources(skills)]
    .filter((ref) => ref.path)
    .map(
      (ref) =>
        `${ref.name}: local path in project config ${file}; machine-specific paths belong in the user config`,
    );
}

// Notes, not failures: docs that predate a check are the developer's to change. Broken links have their own check, and
// samples and the budget need a build or a branch to compare with, so those are left to CI.
function docsNotes(root: string, docs: { file: string; text: string }[]) {
  const { managedDocsChecks = [], managedDocsMaxBytes = DEFAULT_DOCS_MAX_BYTES } =
    readManagedChecks(root);
  const text = new Map(docs.map((doc) => [doc.file, doc.text]));
  const tree = { files: new Set(text.keys()), read: (path: string) => text.get(path) ?? "" };
  const failures = [
    ...validateDocs(
      tree,
      managedDocsChecks.filter((check) => check !== "links"),
    ).failures,
    ...(managedDocsChecks.includes("size")
      ? validateDocSizes(tree, managedDocsMaxBytes).failures
      : []),
  ];
  return failures.map(({ file, issue }) => `${file}: ${issue}`);
}

// Runs this CLI's own copy of the script, so a target project's edited or outdated one can't hide a finding.
function secretNotes(root: string, env: NodeJS.ProcessEnv) {
  const template = templates.hooks.find(({ path }) => path === `${HOOKS_DIR}/check-secrets`)!;
  const script = render(
    template.body,
    hookVars({
      protected: DEFAULT_PROTECTED,
      docsChecks: [],
      docsMaxBytes: DEFAULT_DOCS_MAX_BYTES,
      architectureChecks: false,
      regressionTests: false,
      pushChecks: false,
      ciCommands: [],
    }),
  );
  const { status, stdout } = runShellScript(root, script, ["--all"], env);
  if (status !== 0 && status !== 1)
    return ["Tracked files weren't scanned for secrets: the check couldn't run"];
  return stdout
    .split("\n")
    .filter(Boolean)
    .map((line) => `Possible secret in ${line}`);
}

type HookFolders = Pick<RepoState, "hooksPath" | "defaultHooks">;

function prepareNotes(root: string, { hooksPath, defaultHooks }: HookFolders) {
  const manifest = readOrEmpty(join(root, "package.json"));
  if (
    !manifest ||
    manifest.includes("core.hooksPath") ||
    (hooksPath !== undefined && !isOurHooksPath(hooksPath)) ||
    defaultHooks.active.length
  )
    return [];
  return [
    `A fresh clone starts with the hooks off. To turn them on at install, add this to "prepare" in package.json: git config core.hooksPath ${HOOKS_DIR}`,
  ];
}

function unusedHooksNotes({ hooksPath = "", defaultHooks: { dir, active } }: HookFolders) {
  if (!active.length || !isOurHooksPath(hooksPath)) return [];
  return [
    `${dir} has hooks that git no longer runs, because core.hooksPath is ${HOOKS_DIR}: ${active.join(", ")}. To use them again, run git config --unset core.hooksPath, then init-bruv doctor, which shows how to run both`,
  ];
}

function checkFiles(root: string): Check {
  const missing = ["AGENTS.md", DOCS_MAP_PATH].filter((p) => !pathExists(join(root, p)));
  return missing.length
    ? { ok: false, label: `Missing ${missing.join(", ")}`, fix: "init-bruv init" }
    : { ok: true, label: `AGENTS.md and ${DOCS_MAP_PATH} exist` };
}

function checkHooksPath(root: string, { hooksPath, defaultHooks }: HookFolders): Check {
  if (hooksPath === undefined && !defaultHooks.active.length) {
    return {
      ok: false,
      label: "Git hooks are off: core.hooksPath isn't set",
      fix: `git config core.hooksPath ${HOOKS_DIR}`,
    };
  }
  if (hooksPath !== undefined && isOurHooksPath(hooksPath))
    return { ok: true, label: `Git hooks are on (core.hooksPath = ${hooksPath})` };
  const dir = hooksPath ?? defaultHooks.dir;
  const notCalled = hooksNotCallingOurs(root, dir, HOOK_NAMES);
  if (!notCalled.length) return { ok: true, label: `Git hooks are on (${dir} calls ${HOOKS_DIR})` };
  return {
    ok: false,
    label: `Git runs the hooks in ${dir}, and they don't call ${notCalled.map((name) => `${HOOKS_DIR}/${name}`).join(", ")}`,
    details: chainingHelp(dir, notCalled),
  };
}

/** Project config the managed scripts don't follow yet, because init hasn't run since it changed. */
function unappliedConfig(root: string, files: ConfigFile[]) {
  const { docsChecks, docsMaxBytes, architectureChecks, regressionTests, pushChecks, ciCommands } =
    projectLayer(files);
  const {
    managedDocsChecks,
    managedDocsMaxBytes,
    managedArchitectureChecks,
    managedRegressionTests,
    managedPushChecks,
    managedPushCommands,
  } = readManagedChecks(root);
  const differs =
    docsChecks &&
    managedDocsChecks &&
    DOCS_CHECKS.some((check) => docsChecks.includes(check) !== managedDocsChecks.includes(check));
  return [
    ...(differs
      ? [
          `docsChecks in the project config is ${docsChecks.join(", ") || "none"}, but the hooks run ${managedDocsChecks.join(", ") || "none"}`,
        ]
      : []),
    ...(docsMaxBytes && managedDocsMaxBytes && docsMaxBytes !== managedDocsMaxBytes
      ? [
          `docsMaxBytes in the project config is ${docsMaxBytes}, but the hooks allow ${managedDocsMaxBytes}`,
        ]
      : []),
    ...(architectureChecks !== undefined &&
    managedArchitectureChecks !== undefined &&
    architectureChecks !== managedArchitectureChecks
      ? [
          `architectureChecks in the project config is ${architectureChecks}, but in the hooks it is ${managedArchitectureChecks}`,
        ]
      : []),
    ...(regressionTests !== undefined &&
    managedRegressionTests !== undefined &&
    regressionTests !== managedRegressionTests
      ? [
          `regressionTests in the project config is ${regressionTests}, but in the hooks it is ${managedRegressionTests}`,
        ]
      : []),
    ...(pushChecks !== undefined &&
    managedPushChecks !== undefined &&
    pushChecks !== managedPushChecks
      ? [
          `pushChecks in the project config is ${pushChecks}, but in the hooks it is ${managedPushChecks}`,
        ]
      : []),
    ...(ciCommands && managedPushCommands && !isDeepStrictEqual(ciCommands, managedPushCommands)
      ? [
          `ciCommands in the project config is ${ciCommands.join(", ") || "none"}, but before a push the hooks run ${managedPushCommands.join(", ") || "none"}`,
        ]
      : []),
  ];
}

function checkHooks(root: string, files: ConfigFile[]): Check {
  const {
    managedDocsChecks: docsChecks = [],
    managedArchitectureChecks: architectureChecks = false,
    managedRegressionTests: regressionTests = false,
  } = readManagedChecks(root);
  const current = { docsChecks, architectureChecks, regressionTests };
  const problems = MANAGED_SCRIPTS.flatMap((name) => {
    const path = `${HOOKS_DIR}/${name}`;
    const file = join(root, path);
    if (!pathExists(file)) return !isScriptNeeded(path, current) ? [] : [`${path} is missing`];
    const text = readText(file);
    const version = hookVersion(text);
    if (version === undefined && name === "pre-commit" && text.includes(RUN_CHECKS)) return [];
    if (version === undefined) return [`${path} isn't managed by init-bruv`];
    if (version < HOOKS_VERSION) return [`${path} is v${version}; the latest is v${HOOKS_VERSION}`];
    if (version > HOOKS_VERSION)
      return [`${path} is v${version}, newer than this CLI (v${HOOKS_VERSION})`];
    return isExecutable(file) ? [] : [`${path} isn't executable`];
  }).concat(unappliedConfig(root, files));
  return problems.length
    ? {
        ok: false,
        label: "Managed git hooks are missing or outdated",
        fix: "init-bruv init",
        details: problems,
      }
    : { ok: true, label: `Managed git hooks are current (v${HOOKS_VERSION})` };
}

function checkLinks(root: string, docs: { file: string; text: string }[]): Check {
  const broken = docs.flatMap(({ file, text }) =>
    relativeLinks(text)
      .filter(
        (target) =>
          !pathExists(
            target.startsWith("/") ? join(root, target) : resolve(root, dirname(file), target),
          ),
      )
      .map((target) => `${file} → ${target}`),
  );
  return broken.length
    ? {
        ok: false,
        label: `${broken.length} broken doc link(s)`,
        fix: "Fix or remove each link",
        details: broken,
      }
    : { ok: true, label: `No broken links in ${docs.length} doc(s)` };
}

export function countTodos(markdown: string) {
  return prose(markdown).match(/TODO\(maintainer\)/g)?.length ?? 0;
}

function checkDocsMap(root: string): Check {
  const text = readOrEmpty(join(root, DOCS_MAP_PATH));
  if (!text) return { ok: true, label: "No docs map to check" };
  const rules = parseDocsMap(text);
  const files = projectFiles(root);
  const problems = rules.flatMap((rule) => {
    const where = `${DOCS_MAP_PATH}:${rule.line}`;
    const out: string[] = [];
    if (!pathExists(join(root, rule.doc)))
      out.push(`${where} points at ${rule.doc}, which doesn't exist`);
    const re = globToRegExp(rule.glob);
    if (!files.some((f) => re.test(f))) out.push(`${where} glob '${rule.glob}' matches no file`);
    return out;
  });
  return problems.length
    ? {
        ok: false,
        label: "Docs map has rules that point at nothing",
        fix: `Fix or remove the rules in ${DOCS_MAP_PATH}`,
        details: problems,
      }
    : { ok: true, label: `Docs map: ${rules.length} rule(s), all valid` };
}

/** Nothing when the checks are off. Which code breaks a rule is for the check itself to say. */
function checkArchitectureRules(root: string): Check[] {
  if (!readManagedChecks(root).managedArchitectureChecks) return [];
  const { rules, errors } = parseRules(readOrEmpty(join(root, ARCHITECTURE_RULES_PATH)));
  const files = projectFiles(root);
  const unmatched = rules
    .filter(({ kind, matches }) => kind === "no-import" && !files.some(matches[0]!))
    .map(({ line, globs }) => `${ARCHITECTURE_RULES_PATH}:${line} '${globs[0]}' matches no file`);
  const problems = [...errors, ...unmatched];
  return problems.length
    ? [
        {
          ok: false,
          label: "Architecture rules have problems",
          fix: `Fix or remove the rules in ${ARCHITECTURE_RULES_PATH}`,
          details: problems,
        },
      ]
    : [{ ok: true, label: `Architecture rules: ${rules.length} rule(s), all valid` }];
}

/** Nothing when the checks are off. Whether the tests catch each bug takes a test run, which is left to CI. */
function checkRegressions(root: string): Check[] {
  if (!readManagedChecks(root).managedRegressionTests) return [];
  const { bugs, errors } = readRegressions(root);
  return errors.length
    ? [
        {
          ok: false,
          label: "Regressions have problems",
          fix: "Fix each problem listed here",
          details: errors,
        },
      ]
    : [{ ok: true, label: `Regressions: ${bugs.length} listed, all applicable` }];
}

/** Nothing when no workflow runs a script that is gone. */
function checkWorkflows(root: string): Check[] {
  const packageJson = readIfExists(join(root, "package.json"));
  const missing = readWorkflows(root).flatMap(({ file, text }) =>
    missingScripts(text, packageJson).map((name) => `${file} runs '${name}'`),
  );
  return missing.length
    ? [
        {
          ok: false,
          label: "CI runs scripts that package.json doesn't have",
          fix: "Update the workflow, or add the script back",
          details: missing,
        },
      ]
    : [];
}

function ciNotes(root: string) {
  const {
    managedDocsChecks = [],
    managedRegressionTests,
    managedPushChecks,
  } = readManagedChecks(root);
  const ciOnly = [
    ...managedDocsChecks.filter((check) => check === "orphans" || check === "samples"),
    ...(managedRegressionTests ? ["regression tests"] : []),
  ];
  if (
    !ciOnly.length ||
    managedPushChecks ||
    readWorkflows(root).some(({ text }) => text.includes(RUN_CHECKS))
  )
    return [];
  return [
    `No GitHub workflow runs ${RUN_CHECKS}, and these only run in CI: ${ciOnly.join(", ")}. To add one: init-bruv --ci. To run them before each push: init-bruv --push-checks`,
  ];
}

/** The workflow is the developer's to change, so a different rule may be meant. */
function prTitleNotes(root: string) {
  const text = readOrEmpty(join(root, PR_TITLE_WORKFLOW_PATH));
  if (
    !text.includes("PATTERN: '") ||
    (text.includes(`PATTERN: '${COMMIT_PATTERN}'`) &&
      text.includes(`MAX_SUBJECT: '${MAX_SUBJECT}'`))
  )
    return [];
  return [
    `${PR_TITLE_WORKFLOW_PATH} and the commit-msg hook accept different titles. To get the current rule, delete it and run: init-bruv --github-files pr-title`,
  ];
}

function checkRootGlossary(root: string): Check {
  return pathExists(join(root, "GLOSSARY.md"))
    ? {
        ok: false,
        label: "Root GLOSSARY.md exists",
        fix: "Move its terms into docs/internals/00_glossary.md and delete it",
      }
    : { ok: true, label: "Glossary lives in docs/internals/00_glossary.md only" };
}

export function runDoctor(root: string, env: NodeJS.ProcessEnv = process.env) {
  const report = doctor(root, env);
  return { ok: report.checks.every(({ ok }) => ok), text: formatDoctor(report) };
}

export function formatDoctor({ checks, todos, notes }: DoctorReport) {
  const lines = checks.flatMap((c) => [
    `${c.ok ? "✓" : "✗"} ${c.label}`,
    ...(c.details ?? []).map((d) => `    ${d}`),
    ...(c.fix ? [`    fix: ${c.fix}`] : []),
  ]);
  lines.push(...notes.map((note) => `ℹ ${note}`));
  if (todos !== undefined)
    lines.push(`ℹ ${todos} TODO(maintainer) item(s) left in AGENTS.md, README.md and docs/`);
  return lines.join("\n");
}
