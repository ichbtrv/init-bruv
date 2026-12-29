import type { DocsCheck } from "../rules/rules.ts";
import type { CiProject } from "./ci.ts";
import type { GithubFile } from "./github-files.ts";

export type DescriptionSource = "package.json" | "GitHub" | "the README";
export type Script = { content: string; executable: boolean };

export type RepoState = {
  root: string;
  isGitRepo: boolean;
  hooksPath: string | undefined;
  /** Where git looks for hooks while core.hooksPath isn't set, and the ones there that it runs. */
  defaultHooks: { dir: string; active: string[] };
  hasOrigin: boolean;
  hasCommits: boolean;
  headBranch: string | undefined;
  headCommit: string | undefined;
  branches: string[];
  partialCommitBlockedBy: "merge" | "cherry-pick" | undefined;
  existing: ReadonlySet<string>;
  linksAllSkills: boolean;
  /** Symlinks at, or on the way to, the paths init can write. */
  links: ReadonlySet<string>;
  folderName: string;
  packageName: string | undefined;
  description: { text: string; source: DescriptionSource } | undefined;
  ci: CiProject;
  /** The CI workflow the project already has at the path init would use. */
  ciWorkflow: { path: string; text: string } | undefined;
  /** Where the project already has issue or PR templates. GitHub accepts several places and spellings. */
  githubTemplates: Partial<Record<GithubFile, string>>;
  managedProtected: string[] | undefined;
  /** The check settings in the current managed scripts. */
  managedDocsChecks: DocsCheck[] | undefined;
  managedDocsMaxBytes: number | undefined;
  managedArchitectureChecks: boolean | undefined;
  managedRegressionTests: boolean | undefined;
  managedPushChecks: boolean | undefined;
  managedPushCommands: string[] | undefined;
  scripts: ReadonlyMap<string, Script>;
  stagedPaths: ReadonlySet<string>;
  unstagedScripts: ReadonlySet<string>;
};

/** The first plain paragraph between the title and the next heading, skipping badges, images and unfilled TODOs. */
export function readmeIntro(readme: string) {
  const intro = readme
    .replace(/\r/g, "")
    .replace(/<!--[\s\S]*?-->/g, "")
    .match(/^# .*\n([\s\S]*?)(?=^#|(?![\s\S]))/m)?.[1];
  return intro
    ?.split(/\n\s*\n/)
    .map((paragraph) => paragraph.trim().replace(/\s+/g, " "))
    .find(
      (paragraph) =>
        /^[\p{L}\p{N}*_`]/u.test(paragraph) &&
        !paragraph.startsWith("```") &&
        !/^[*_] /.test(paragraph) &&
        !paragraph.startsWith("TODO"),
    );
}
