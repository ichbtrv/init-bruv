import {
  ARCHITECTURE_RULES_PATH,
  HOOKS_DIR,
  MANAGED_SCRIPTS,
  RELEASE_SCRIPT_PATH,
  RELEASE_WORKFLOW_PATH,
  SAFETY_README_PATH,
} from "../rules/rules.ts";
import {
  GITHUB_FILE_PATHS,
  GITHUB_FILES,
  type GithubFile,
  LABELS_WORKFLOW_PATH,
} from "./github-files.ts";
import type { ShippedSkill } from "./skills.ts";

type TemplateFile = { path: string; body: string };

export type Templates = {
  human: TemplateFile[];
  architectureRules: TemplateFile;
  safetyReadme: TemplateFile;
  ciWorkflow: TemplateFile;
  release: TemplateFile[];
  githubFiles: { name: GithubFile; files: TemplateFile[] }[];
  skills: { name: ShippedSkill; files: TemplateFile[] }[];
  labels: TemplateFile;
  hooks: TemplateFile[];
  hookAttributes: TemplateFile;
};

export const HUMAN_FILES = [
  "AGENTS.md",
  "CLAUDE.md",
  "README.md",
  "docs/PROJECT.md",
  "docs/internals/00_glossary.md",
  "docs/internals/01_architecture.md",
  "docs/internals/02_testing.md",
  "docs/internals/03_scripts.md",
  "docs/internals/adr/README.md",
  "docs/operations/00_development.md",
  "docs/user/README.md",
  "docs/docs-map",
  ".agents/skills/fill-docs/SKILL.md",
  ".gitignore",
];

export const HOOK_ATTRIBUTES_PATH = `${HOOKS_DIR}/.gitattributes`;

export const SCRIPT_FILES = ["package.json", "Makefile", "justfile"];

export const INSPECTED_PATHS = [
  ...HUMAN_FILES,
  ARCHITECTURE_RULES_PATH,
  SAFETY_README_PATH,
  RELEASE_WORKFLOW_PATH,
  RELEASE_SCRIPT_PATH,
  ...GITHUB_FILES.flatMap((name) => GITHUB_FILE_PATHS[name]),
  LABELS_WORKFLOW_PATH,
  ...MANAGED_SCRIPTS.map((name) => `${HOOKS_DIR}/${name}`),
  HOOK_ATTRIBUTES_PATH,
  ...SCRIPT_FILES,
  "GLOSSARY.md",
];

export function render(body: string, vars: Record<string, string>) {
  return body.replace(/\{\{(\w+)\}\}/g, (match, key: string) => vars[key] ?? match);
}
