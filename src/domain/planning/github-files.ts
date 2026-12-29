import { type HookSettings, hookVars, parseChoices, shellQuote } from "../rules/rules.ts";
import { yamlBranches } from "./ci.ts";

export const GITHUB_FILES = [
  "issue-templates",
  "pr-template",
  "pr-title",
  "pr-size",
  "stale-issues",
] as const;
export type GithubFile = (typeof GITHUB_FILES)[number];

const WORKFLOWS_DIR = ".github/workflows";
export const ISSUE_TEMPLATES_DIR = ".github/ISSUE_TEMPLATE";
export const PR_TITLE_WORKFLOW_PATH = `${WORKFLOWS_DIR}/pr-title.yml`;
export const LABELS_WORKFLOW_PATH = `${WORKFLOWS_DIR}/labels.yml`;
export const GITHUB_FILE_PATHS: Record<GithubFile, readonly string[]> = {
  "issue-templates": ["bug_report.yml", "feature.yml", "prd.yml", "config.yml"].map(
    (name) => `${ISSUE_TEMPLATES_DIR}/${name}`,
  ),
  "pr-template": [".github/pull_request_template.md"],
  "pr-title": [PR_TITLE_WORKFLOW_PATH],
  "pr-size": [`${WORKFLOWS_DIR}/pr-size.yml`],
  "stale-issues": [`${WORKFLOWS_DIR}/stale-needs-info.yml`],
};
const NEEDS_LABELS: readonly GithubFile[] = ["issue-templates", "pr-size", "stale-issues"];

export type Label = { name: string; color: string; description: string };
export const ISSUE_TEMPLATE_LABELS: readonly Label[] = [
  { name: "bug", color: "d73a4a", description: "Something is broken" },
  { name: "enhancement", color: "a2eeef", description: "A new behavior or improvement" },
  { name: "prd", color: "5319e7", description: "A problem, solution and scope before code" },
];
const LABELS: readonly Label[] = [
  ...ISSUE_TEMPLATE_LABELS,
  { name: "needs more info", color: "fbca04", description: "Waiting on a reply from the author" },
  { name: "size: small", color: "0e8a16", description: "Under 50 changed lines" },
  { name: "size: medium", color: "fbca04", description: "50 to 249 changed lines" },
  { name: "size: large", color: "d93f0b", description: "250 to 999 changed lines" },
  { name: "size: x-large", color: "b60205", description: "1000 or more changed lines" },
];

export const addsWorkflow = (file: GithubFile) =>
  GITHUB_FILE_PATHS[file].some((path) => path.startsWith(`${WORKFLOWS_DIR}/`));
export const needsLabelsWorkflow = (files: readonly GithubFile[], { ciOff }: { ciOff: boolean }) =>
  files.some((file) => NEEDS_LABELS.includes(file) && (addsWorkflow(file) || !ciOff));
export const labelArgs = ({ name, color, description }: Label) => [
  "label",
  "create",
  name,
  "--color",
  color,
  "--description",
  description,
];
export const labelCommand = (label: Label) => ["gh", ...labelArgs(label)].map(shellQuote).join(" ");
export const isGithubFile = (name: unknown): name is GithubFile =>
  (GITHUB_FILES as readonly unknown[]).includes(name);

/** Splits a comma-separated list of GitHub files, where "none" is an empty one. */
export function parseGithubFiles(list: string) {
  const parsed = parseChoices(list, isGithubFile);
  return parsed
    ? { files: parsed }
    : { error: `GitHub files are: ${GITHUB_FILES.join(", ")}, or none.` };
}

export const githubFileVars = (settings: HookSettings) => ({
  ...hookVars(settings),
  branches: yamlBranches(settings.protected),
  labels: JSON.stringify(LABELS),
});
