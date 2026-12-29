import { join, resolve } from "node:path";
import type { Config } from "../../domain/config/config.ts";
import { type Operation, planSkills } from "../../domain/planning/plan.ts";
import {
  claudeLink,
  FILL_DOCS,
  type OutsideSkill,
  parseSkillRequest,
  type Skill,
  skillDir,
  skillName,
  type SkillRequest,
  SKILLS,
  SKILLS_DIR,
  type SkillSource,
  skillSources,
  sourceLabel,
} from "../../domain/planning/skills.ts";
import { formatPlan } from "../../domain/planning/summary.ts";
import { withoutLogins } from "../../domain/references/same-source.ts";
import { pathExists } from "../../infrastructure/filesystem/project-files.ts";
import { safePath } from "../../infrastructure/filesystem/safe-files.ts";
import {
  isLinkTo,
  readFolder,
  readSkillPaths,
  removePaths,
  skillFolders,
} from "../../infrastructure/filesystem/skill-files.ts";
import { templates } from "../../infrastructure/filesystem/templates.ts";
import { errorText, git } from "../../infrastructure/git/git.ts";
import { localPath } from "../../infrastructure/git/references.ts";
import { readRepo } from "../../infrastructure/git/skill-repo.ts";
import { apply } from "../setup/apply.ts";
import { readConfig } from "../setup/config.ts";

export function loadSkill(
  root: string,
  source: SkillSource,
  env: NodeJS.ProcessEnv = process.env,
): OutsideSkill {
  const { name } = source;
  const label = sourceLabel(source);
  if (readSkillPaths(root).existing.has(skillDir(name))) return { name, source: label, files: [] };
  try {
    return source.git === undefined
      ? { name, source: label, files: readFolder(localPath(root, withoutLogins(source.path), env)) }
      : { name, ...readRepo(root, source, env) };
  } catch (error) {
    return { name, source: label, problem: withoutLogins(errorText(error)) };
  }
}

export function loadRequestedSkill(root: string, request: SkillRequest) {
  const parsed = parseSkillRequest(request);
  return "skill" in parsed ? loadSkill(root, parsed.skill) : parsed;
}

export type SkillRow = { name: string; source: string; inProject: boolean };

export function listSkills(root: string): SkillRow[] {
  const { config } = readConfig(root);
  const present = skillFolders(root);
  const known = [
    ...SKILLS.map((name) => ({ name, source: "built in" })),
    ...skillSources(config.skills).map((skill) => ({
      name: skill.name,
      source: sourceLabel(skill),
    })),
  ];
  const others = present
    .filter((name) => !known.some((skill) => skill.name === name))
    .map((name) => ({ name, source: name === FILL_DOCS ? "built in" : "this project" }));
  return [...known, ...others].map((skill) => ({
    ...skill,
    inProject: present.includes(skill.name),
  }));
}

function findSkill(
  config: Config,
  request: SkillRequest,
  cwd: string,
): { skill: Skill } | { problem: string } {
  const known = [...SKILLS, ...skillSources(config.skills)].find(
    (skill) => skillName(skill) === request.source,
  );
  if (known && !request.ref && !request.dir) return { skill: known };
  const parsed = parseSkillRequest(request);
  if ("problem" in parsed) return parsed;
  const { skill } = parsed;
  if (skill.path !== undefined)
    return {
      skill: skill.path.startsWith("~") ? skill : { ...skill, path: resolve(cwd, skill.path) },
    };
  return {
    skill: /^\.\.?([/\\]|$)/.test(skill.git) ? { ...skill, git: resolve(cwd, skill.git) } : skill,
  };
}

export function planAdd(
  root: string,
  skill: Skill,
  env: NodeJS.ProcessEnv = process.env,
): { ops: Operation[] } | { problem: string } {
  const outside = typeof skill === "string" ? undefined : loadSkill(root, skill, env);
  if (outside && "problem" in outside)
    return { problem: `${outside.name} can't be added from ${outside.source}: ${outside.problem}` };
  return {
    ops: planSkills(
      readSkillPaths(root),
      { skills: [skillName(skill)], ...(outside && { outsideSkills: [outside] }) },
      templates,
    ),
  };
}

export type SkillPreview = { lines: string[]; add: () => string };

export function previewSkill(
  root: string,
  request: SkillRequest,
  { cwd, dryRun }: { cwd: string; dryRun: boolean },
): SkillPreview | { problem: string } {
  const found = findSkill(readConfig(root).config, request, cwd);
  if ("problem" in found) return found;
  const planned = planAdd(root, found.skill);
  if ("problem" in planned) return planned;
  const { ops } = planned;
  return {
    lines: formatPlan({ ops }).split("\n"),
    add: () => {
      if (ops.every(({ kind }) => kind === "skip"))
        return "Nothing to add: the project already has this skill.";
      if (dryRun) return "Dry run: nothing was written.";
      apply(root, ops);
      return `Added, but not committed.${typeof found.skill === "string" ? "" : " It came from outside this repo, so read it before you commit it."}`;
    },
  };
}

export function removeSkill(
  root: string,
  name: string,
  { dryRun }: { dryRun: boolean },
): { text: string } | { problem: string } {
  if (!skillFolders(root).includes(name))
    return {
      problem: `${withoutLogins(name)} isn't a skill in this project. To see them: init-bruv skills`,
    };
  const dir = skillDir(name);
  const tracked = git(root, ["ls-files", "--", dir]);
  const changes = git(root, [
    "status",
    "--porcelain",
    "--ignored",
    "--untracked-files=all",
    "--",
    dir,
  ]);
  if (!tracked || changes !== "")
    return {
      problem: `${dir} has files or changes that aren't committed, so removing it could lose them. Commit them first, or delete the folder yourself.`,
    };
  const link = claudeLink(name);
  const isOurLink = isLinkTo(join(root, link.path), link.target);
  const removals = [dir, ...(isOurLink ? [link.path] : [])].map((path) =>
    safePath(root, path, { replacesLink: true }),
  );
  if (dryRun) return { text: `Dry run: ${dir} was not removed.` };
  removePaths(removals);
  return {
    text: `Removed ${name}. The removal isn't committed; until it is, this brings it back: git restore ${dir}${isOurLink ? ` ${link.path}` : ""}`,
  };
}

export function skillNotes(root: string, projectSkills: readonly Skill[] = []) {
  const present = skillFolders(root);
  const missing = projectSkills
    .map(skillName)
    .filter((name) => !present.includes(name))
    .map(
      (name) =>
        `${name}: in the project config, but not in ${SKILLS_DIR}/. To add it: init-bruv skills add ${name}`,
    );
  const dangling = [...readSkillPaths(root).existing]
    .filter((path) => path.startsWith(claudeLink("").path) && !pathExists(join(root, path)))
    .map(
      (path) =>
        `${path} links to a skill that isn't there. Delete the link, or add the skill again`,
    );
  return [...missing, ...dangling];
}
