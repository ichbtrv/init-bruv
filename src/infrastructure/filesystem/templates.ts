import { readFileSync } from "node:fs";
import { CI_WORKFLOW_PATH } from "../../domain/planning/ci.ts";
import {
  GITHUB_FILE_PATHS,
  GITHUB_FILES,
  LABELS_WORKFLOW_PATH,
} from "../../domain/planning/github-files.ts";
import { SKILL_PATHS, SKILLS } from "../../domain/planning/skills.ts";
import {
  HOOK_ATTRIBUTES_PATH,
  HUMAN_FILES,
  type Templates,
} from "../../domain/planning/template-files.ts";
import {
  ARCHITECTURE_RULES_PATH,
  HOOKS_DIR,
  MANAGED_SCRIPTS,
  RELEASE_SCRIPT_PATH,
  RELEASE_WORKFLOW_PATH,
  SAFETY_README_PATH,
} from "../../domain/rules/rules.ts";

const root = new URL("../../../templates/", import.meta.url);
const read = (name: string) => readFileSync(new URL(name, root), "utf8");

// Stored without the dot: packing drops a file named .gitignore, and git would apply it to this repo.
const storedAs = (path: string) => (path === ".gitignore" ? "gitignore" : path);

export const templates: Templates = {
  human: HUMAN_FILES.map((path) => ({ path, body: read(storedAs(path)) })),
  architectureRules: { path: ARCHITECTURE_RULES_PATH, body: read(ARCHITECTURE_RULES_PATH) },
  safetyReadme: { path: SAFETY_README_PATH, body: read(SAFETY_README_PATH) },
  ciWorkflow: { path: CI_WORKFLOW_PATH, body: read(CI_WORKFLOW_PATH) },
  release: [RELEASE_WORKFLOW_PATH, RELEASE_SCRIPT_PATH].map((path) => ({ path, body: read(path) })),
  githubFiles: GITHUB_FILES.map((name) => ({
    name,
    files: GITHUB_FILE_PATHS[name].map((path) => ({ path, body: read(path) })),
  })),
  skills: SKILLS.map((name) => ({
    name,
    files: SKILL_PATHS[name].map((path) => ({ path, body: read(path) })),
  })),
  labels: { path: LABELS_WORKFLOW_PATH, body: read(LABELS_WORKFLOW_PATH) },
  hooks: MANAGED_SCRIPTS.map((name) => ({
    path: `${HOOKS_DIR}/${name}`,
    body: read(`hooks/${name}`),
  })),
  hookAttributes: { path: HOOK_ATTRIBUTES_PATH, body: read("hooks/gitattributes") },
};

export const readUserConfigTemplate = () => read("user-config.yaml");
