import { existsSync, readdirSync, readFileSync } from "node:fs";
import { basename, join } from "node:path";
import { CI_WORKFLOW_PATH, detectCi } from "../../domain/planning/ci.ts";
import { ISSUE_TEMPLATES_DIR } from "../../domain/planning/github-files.ts";
import { readmeIntro, type RepoState } from "../../domain/planning/repo-state.ts";
import { CLAUDE_SKILLS_DIR, SKILL_PATHS } from "../../domain/planning/skills.ts";
import { INSPECTED_PATHS } from "../../domain/planning/template-files.ts";
import { withParents } from "../../domain/rules/paths.ts";
import { bakedProtected, HOOKS_DIR, MANAGED_SCRIPTS } from "../../domain/rules/rules.ts";
import {
  changedPaths,
  currentBranch,
  git,
  hasCommits,
  headCommit,
  isGitRepoAt,
  localBranches,
  partialCommitBlocker,
} from "../git/git.ts";
import { readDefaultHooks, readHooksPath } from "../git/hooks.ts";
import { readGithubDescription } from "../github/github.ts";
import { readManagedChecks } from "./managed-hooks.ts";
import { isExecutable, readIfExists, readOrEmpty } from "./project-files.ts";
import { isLink } from "./safe-files.ts";
import { readSkillPaths } from "./skill-files.ts";

export function readRepoState(
  root: string,
  { askGithub = true }: { askGithub?: boolean } = {},
): RepoState {
  const scripts = MANAGED_SCRIPTS.map((name) => `${HOOKS_DIR}/${name}`);
  const isGitRepo = isGitRepoAt(root);
  const origin = isGitRepo ? git(root, ["remote", "get-url", "origin"]) : undefined;
  const skills = readSkillPaths(root);
  return {
    root,
    isGitRepo,
    hooksPath: readHooksPath(root),
    defaultHooks: readDefaultHooks(root),
    hasOrigin: origin !== undefined,
    hasCommits: isGitRepo && hasCommits(root),
    headBranch: isGitRepo ? currentBranch(root) : undefined,
    headCommit: isGitRepo ? headCommit(root) : undefined,
    branches: isGitRepo ? localBranches(root) : [],
    partialCommitBlockedBy: isGitRepo ? partialCommitBlocker(root) : undefined,
    existing: new Set([
      ...INSPECTED_PATHS.filter((p) => existsSync(join(root, p))),
      ...skills.existing,
    ]),
    linksAllSkills: skills.linksAllSkills,
    links: new Set(
      [
        ...INSPECTED_PATHS,
        CI_WORKFLOW_PATH,
        ...Object.values(SKILL_PATHS).flat(),
        CLAUDE_SKILLS_DIR,
      ]
        .flatMap(withParents)
        .filter((path) => isLink(join(root, path))),
    ),
    folderName: basename(root),
    packageName: readPackageField(root, "name"),
    description: readDescription(root, askGithub ? origin : undefined),
    ci: detectCi((path) => readIfExists(join(root, path))),
    ciWorkflow: readCiWorkflow(root),
    githubTemplates: readGithubTemplates(root),
    managedProtected: bakedProtected(readOrEmpty(join(root, HOOKS_DIR, "commit-msg"))),
    ...readManagedChecks(root),
    scripts: new Map(
      scripts
        .filter((path) => existsSync(join(root, path)))
        .map((path) => [
          path,
          {
            content: readFileSync(join(root, path), "utf8"),
            executable: isExecutable(join(root, path)),
          },
        ]),
    ),
    stagedPaths: isGitRepo ? changedPaths(root, ["--cached"]) : new Set(),
    unstagedScripts: isGitRepo ? changedPaths(root, ["--", HOOKS_DIR]) : new Set(),
  };
}

function readCiWorkflow(root: string) {
  for (const path of [CI_WORKFLOW_PATH, CI_WORKFLOW_PATH.replace(/yml$/, "yaml")]) {
    const text = readIfExists(join(root, path));
    if (text !== undefined) return { path, text };
  }
  return undefined;
}

function readGithubTemplates(root: string): RepoState["githubTemplates"] {
  const list = (dir: string) => {
    try {
      return readdirSync(join(root, dir)).map((name) => join(dir, name));
    } catch {
      return [];
    }
  };
  const named = (dirs: string[], pattern: RegExp) =>
    dirs.flatMap(list).find((path) => pattern.test(basename(path)));
  const issues = list(ISSUE_TEMPLATES_DIR).length
    ? ISSUE_TEMPLATES_DIR
    : named(["", ".github", "docs"], /^issue_template\.md$/i);
  const pr = named(["", ".github", "docs"], /^pull_request_template(\.(md|txt))?$/i);
  return { ...(issues && { "issue-templates": issues }), ...(pr && { "pr-template": pr }) };
}

function readDescription(root: string, origin: string | undefined): RepoState["description"] {
  const packaged = readPackageField(root, "description");
  if (packaged) return { text: packaged, source: "package.json" };
  const github = origin && readGithubDescription(root, origin);
  if (github) return { text: github, source: "GitHub" };
  const readme = readmeIntro(readOrEmpty(join(root, "README.md")));
  return readme ? { text: readme, source: "the README" } : undefined;
}

function readPackageField(root: string, field: "name" | "description") {
  try {
    const value: unknown = JSON.parse(readFileSync(join(root, "package.json"), "utf8"))[field];
    return (typeof value === "string" && value.trim()) || undefined;
  } catch {
    return undefined;
  }
}
