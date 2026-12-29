import type { Config, ConfigLayer } from "../config/config.ts";
import { parseBranches } from "../rules/branches.ts";
import {
  DEFAULT_DOCS_MAX_BYTES,
  DEFAULT_PROTECTED,
  INIT_COMMIT_MESSAGE,
  parseDocsChecks,
} from "../rules/rules.ts";
import type { Agent } from "./agents.ts";
import { parseCommands } from "./ci.ts";
import { parseGithubFiles } from "./github-files.ts";
import type { Answers } from "./plan.ts";
import type { DescriptionSource, RepoState } from "./repo-state.ts";
import { parseSkills, skillName, skillSources } from "./skills.ts";

export type InputFlags = {
  name?: string;
  description?: string;
  protected?: string;
  docsChecks?: string;
  architectureChecks?: boolean;
  regressionTests?: boolean;
  pushChecks?: boolean;
  ci?: boolean;
  ciCommands?: string;
  releases?: boolean;
  githubFiles?: string;
  skills?: string;
  github?: boolean;
  fill?: Agent;
  context?: string;
  commit?: boolean;
  commitMessage?: string;
  commitBranch?: boolean;
};

export function defaultAnswers(
  state: RepoState,
  flags: InputFlags,
  interactive: boolean,
  config: Config = { references: [] },
  project: ConfigLayer = {},
): Answers {
  const protectedFlag = flags.protected === undefined ? undefined : parseBranches(flags.protected);
  const docsFlag = flags.docsChecks === undefined ? undefined : parseDocsChecks(flags.docsChecks);
  const githubFlag =
    flags.githubFiles === undefined ? undefined : parseGithubFiles(flags.githubFiles);
  const skillsFlag =
    flags.skills === undefined ? undefined : parseSkills(flags.skills, skillSources(config.skills));
  const pushChecks =
    flags.pushChecks ?? project.pushChecks ?? state.managedPushChecks ?? config.pushChecks ?? false;
  return {
    name: flags.name ?? config.name ?? state.packageName ?? state.folderName,
    description: flags.description ?? config.description ?? state.description?.text ?? "",
    protected:
      (protectedFlag && "branches" in protectedFlag && protectedFlag.branches) ||
      state.managedProtected ||
      config.protected ||
      DEFAULT_PROTECTED,
    // The project's own choice, in its config or its hooks, wins over one developer's defaults:
    // otherwise a teammate's re-run would change the checks for everyone.
    docsChecks:
      (docsFlag && "checks" in docsFlag ? docsFlag.checks : undefined) ??
      project.docsChecks ??
      state.managedDocsChecks ??
      config.docsChecks ??
      [],
    docsMaxBytes:
      project.docsMaxBytes ??
      state.managedDocsMaxBytes ??
      config.docsMaxBytes ??
      DEFAULT_DOCS_MAX_BYTES,
    architectureChecks:
      flags.architectureChecks ??
      project.architectureChecks ??
      state.managedArchitectureChecks ??
      config.architectureChecks ??
      false,
    regressionTests:
      flags.regressionTests ??
      project.regressionTests ??
      state.managedRegressionTests ??
      config.regressionTests ??
      false,
    pushChecks,
    ci: flags.ci ?? (flags.ciCommands === undefined || pushChecks ? config.ci : true) ?? false,
    ciCommands:
      (flags.ciCommands === undefined
        ? (project.ciCommands ?? state.managedPushCommands ?? config.ciCommands)
        : parseCommands(flags.ciCommands)) ?? state.ci.suggested.map(({ command }) => command),
    releases: flags.releases ?? config.releases ?? false,
    githubFiles: githubFlag?.files ?? config.githubFiles ?? [],
    skills: skillsFlag?.skills ?? config.skills?.map(skillName) ?? [],
    // The setup page hides the GitHub question when origin exists, so a yes there would be one the developer never gave.
    github: flags.github ?? config.github ?? (interactive && !state.hasOrigin),
    fill: flags.fill ?? config.fill,
    ...(flags.context !== undefined && { context: flags.context.trim() }),
    ...(flags.commit && {
      commit: {
        message: flags.commitMessage?.trim() ?? INIT_COMMIT_MESSAGE,
        ...(flags.commitBranch && { newBranch: true }),
      },
    }),
  };
}

export type AnswerKey = Exclude<keyof Answers, "docsMaxBytes">;
export type AnswerSource = "a flag" | "the current hooks" | "config" | DescriptionSource;

/** Where each answer that isn't a plain default came from, in the order `defaultAnswers` looks. */
export function answerSources(
  state: RepoState,
  flags: InputFlags,
  config: Config,
  project: ConfigLayer = {},
) {
  const sources: Partial<Record<AnswerKey, AnswerSource>> = {};
  for (const key of [
    "protected",
    "docsChecks",
    "architectureChecks",
    "regressionTests",
    "pushChecks",
    "ci",
    "ciCommands",
    "releases",
    "githubFiles",
    "skills",
    "github",
    "fill",
    "name",
    "description",
  ] as const) {
    if (flags[key] !== undefined) sources[key] = "a flag";
    else if (key === "protected" && state.managedProtected) sources[key] = "the current hooks";
    else if (key === "docsChecks" && !project.docsChecks && state.managedDocsChecks)
      sources[key] = "the current hooks";
    else if (
      key === "architectureChecks" &&
      project[key] === undefined &&
      state.managedArchitectureChecks !== undefined
    )
      sources[key] = "the current hooks";
    else if (
      key === "regressionTests" &&
      project[key] === undefined &&
      state.managedRegressionTests !== undefined
    )
      sources[key] = "the current hooks";
    else if (
      key === "pushChecks" &&
      project[key] === undefined &&
      state.managedPushChecks !== undefined
    )
      sources[key] = "the current hooks";
    else if (key === "ciCommands" && project[key] === undefined && state.managedPushCommands)
      sources[key] = "the current hooks";
    else if (config[key] !== undefined) sources[key] = "config";
    else if (key === "description" && state.description) sources[key] = state.description.source;
  }
  if (flags.context !== undefined) sources.context = "a flag";
  if (flags.commit !== undefined) sources.commit = "a flag";
  return sources;
}
