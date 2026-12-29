import { join } from "node:path";
import { validateDocSizes } from "../../../templates/hooks/check-doc-size.mjs";
import { validateDocs } from "../../../templates/hooks/check-docs.mjs";
import { type ConfigFile, projectLayer } from "../../domain/config/config.ts";
import { PR_TITLE_WORKFLOW_PATH } from "../../domain/planning/github-files.ts";
import { skillSources } from "../../domain/planning/skills.ts";
import { render } from "../../domain/planning/template-files.ts";
import {
  COMMIT_PATTERN,
  DEFAULT_DOCS_MAX_BYTES,
  DEFAULT_PROTECTED,
  HOOKS_DIR,
  hookVars,
  isOurHooksPath,
  MAX_SUBJECT,
  RUN_CHECKS,
} from "../../domain/rules/rules.ts";
import { readManagedChecks } from "../../infrastructure/filesystem/managed-hooks.ts";
import { readOrEmpty, readWorkflows } from "../../infrastructure/filesystem/project-files.ts";
import { runShellScript } from "../../infrastructure/filesystem/shell.ts";
import { templates } from "../../infrastructure/filesystem/templates.ts";
import type { HookFolders } from "./checks.ts";

export function projectPathNotes(files: ConfigFile[]) {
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
export function docsNotes(root: string, docs: { file: string; text: string }[]) {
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
export function secretNotes(root: string, env: NodeJS.ProcessEnv) {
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

export function prepareNotes(root: string, { hooksPath, defaultHooks }: HookFolders) {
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

export function unusedHooksNotes({ hooksPath = "", defaultHooks: { dir, active } }: HookFolders) {
  if (!active.length || !isOurHooksPath(hooksPath)) return [];
  return [
    `${dir} has hooks that git no longer runs, because core.hooksPath is ${HOOKS_DIR}: ${active.join(", ")}. To use them again, run git config --unset core.hooksPath, then init-bruv doctor, which shows how to run both`,
  ];
}

export function ciNotes(root: string) {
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
export function prTitleNotes(root: string) {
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
