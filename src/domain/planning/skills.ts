import { withoutLogins } from "../references/same-source.ts";
import { parseChoices } from "../rules/rules.ts";

export const SKILLS = [
  "pr-description",
  "pr-simplify",
  "pr-shepherd",
  "test-audit",
  "technical-writing",
] as const;
export type ShippedSkill = (typeof SKILLS)[number];

export const SKILL_SOURCE_KEYS = ["name", "path", "git", "ref", "dir"] as const;
export type SkillSource =
  | { name: string; path: string; git?: never }
  | { name: string; git: string; ref?: string; dir?: string; path?: never };
export type Skill = ShippedSkill | SkillSource;

export type SkillFile = { path: string; content: Uint8Array; executable: boolean };
export type OutsideSkill = { name: string; source: string } & (
  | { files: SkillFile[] }
  | { problem: string }
);

export const SKILLS_DIR = ".agents/skills";
export const CLAUDE_SKILLS_DIR = ".claude/skills";
export const FILL_DOCS = "fill-docs";

export const skillDir = (name: string) => `${SKILLS_DIR}/${name}`;
const skillFile = (name: ShippedSkill) => `${skillDir(name)}/SKILL.md`;
export const SKILL_PATHS: Record<ShippedSkill, readonly string[]> = {
  "pr-description": [skillFile("pr-description")],
  "pr-simplify": [skillFile("pr-simplify")],
  "pr-shepherd": [skillFile("pr-shepherd"), `${SKILLS_DIR}/pr-shepherd/agents/openai.yaml`],
  "test-audit": [skillFile("test-audit")],
  "technical-writing": [skillFile("technical-writing")],
};
export const claudeLink = (name: string) => ({
  path: `${CLAUDE_SKILLS_DIR}/${name}`,
  target: `../../${skillDir(name)}`,
});

export const isShipped = (name: unknown): name is ShippedSkill =>
  (SKILLS as readonly unknown[]).includes(name);
export const skillName = (skill: Skill) => (typeof skill === "string" ? skill : skill.name);
export const skillSources = (skills: readonly Skill[] = []) =>
  skills.filter((skill) => typeof skill !== "string");

export function sourceLabel(source: SkillSource) {
  if (source.git === undefined) return withoutLogins(source.path);
  return `${withoutLogins(source.git)}${source.dir ? ` ${source.dir}` : ""}${source.ref ? ` @ ${source.ref}` : ""}`;
}
export function parseSkills(list: string, sources: readonly SkillSource[] = []) {
  const names = [...SKILLS, ...sources.map(({ name }) => name)];
  const parsed = parseChoices(list, (name): name is string => names.includes(name));
  return parsed ? { skills: parsed } : { error: `Skills are: ${names.join(", ")}, or none.` };
}
export const namedSkills = (names: readonly string[], sources: readonly SkillSource[]) =>
  names.flatMap((name): Skill[] =>
    isShipped(name) ? [name] : sources.filter((source) => source.name === name),
  );

const isText = (value: unknown): value is string =>
  typeof value === "string" && value.trim() !== "";
export function readSkillSource(
  raw: Record<string, unknown>,
): { skill: SkillSource } | { key?: string; expected: string } {
  const unknown = Object.keys(raw).find(
    (key) => !(SKILL_SOURCE_KEYS as readonly string[]).includes(key),
  );
  if (unknown) return { key: unknown, expected: `one of: ${SKILL_SOURCE_KEYS.join(", ")}` };
  const { name, path, git, ref, dir } = raw;
  if (!isText(name) || !/^[a-z0-9]+(-[a-z0-9]+)*$/.test(name))
    return { key: "name", expected: "a skill name (lowercase letters, digits and -)" };
  if (isShipped(name) || name === FILL_DOCS)
    return { key: "name", expected: `a name other than ${name}, which is built in` };
  if ((path === undefined) === (git === undefined))
    return { expected: "exactly one of path or git" };
  if (path !== undefined) {
    if (!isText(path)) return { key: "path", expected: "a folder path" };
    if (ref !== undefined || dir !== undefined)
      return { key: ref === undefined ? "dir" : "ref", expected: "git instead of path beside it" };
    return { skill: { name, path: path.trim() } };
  }
  if (!isText(git)) return { key: "git", expected: "a repository URL or path" };
  if (ref !== undefined && (!isText(ref) || /^-|\s/.test(ref)))
    return { key: "ref", expected: "a branch, tag or commit" };
  if (
    dir !== undefined &&
    (!isText(dir) || /^[/\\]/.test(dir) || dir.split(/[/\\]/).includes(".."))
  )
    return { key: "dir", expected: "a folder inside the repository" };
  return {
    skill: {
      name,
      git: git.trim(),
      ...(ref !== undefined && { ref }),
      ...(dir !== undefined && { dir }),
    },
  };
}

export type SkillRequest = { source: string; ref: string; dir: string };
export function parseSkillRequest(
  request: SkillRequest,
): { skill: SkillSource } | { problem: string } {
  const [source, ref, dir] = [request.source, request.ref, request.dir].map((text) =>
    text.trim(),
  ) as [string, string, string];
  if (!source) return { problem: "Enter a folder or a git URL." };
  const isGit = Boolean(ref || dir) || /^[a-z][a-z+.-]*:\/\/|^[^/\\]{2,}:|\.git\/?$/i.test(source);
  const name = withoutLogins(dir || source)
    .replace(/[/\\]+$/, "")
    .split(/[/\\:]/)
    .at(-1)!
    .replace(/\.git$/, "");
  const read = readSkillSource({
    name,
    ...(isGit ? { git: source } : { path: source }),
    ...(ref && { ref }),
    ...(dir && { dir }),
  });
  if ("skill" in read) return read;
  return {
    problem:
      read.key === "name"
        ? `The skill's folder is named "${name}", but it needs ${read.expected}.`
        : `Expected ${read.key ? `${read.key} to be ` : ""}${read.expected}.`,
  };
}
