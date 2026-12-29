import {
  existsSync,
  lstatSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  realpathSync,
  rmSync,
  statSync,
} from "node:fs";
import { join, relative, sep } from "node:path";
import type { RepoState } from "../../domain/planning/repo-state.ts";
import {
  CLAUDE_SKILLS_DIR,
  SKILL_PATHS,
  type SkillFile,
  SKILLS_DIR,
} from "../../domain/planning/skills.ts";

export function readSkillPaths(root: string): Pick<RepoState, "existing" | "linksAllSkills"> {
  const list = (dir: string) =>
    existsSync(join(root, dir)) ? readdirSync(join(root, dir)).map((name) => `${dir}/${name}`) : [];
  return {
    existing: new Set([
      ...list(SKILLS_DIR),
      ...list(CLAUDE_SKILLS_DIR),
      ...Object.values(SKILL_PATHS)
        .flat()
        .filter((path) => existsSync(join(root, path))),
    ]),
    linksAllSkills:
      lstatSync(join(root, CLAUDE_SKILLS_DIR), { throwIfNoEntry: false })?.isSymbolicLink() ??
      false,
  };
}

export function readFolder(folder: string): SkillFile[] {
  if (!existsSync(folder) || !statSync(folder).isDirectory())
    throw new Error(`${folder} is not a folder`);
  if (!readdirSync(folder).includes("SKILL.md"))
    throw new Error("there is no SKILL.md in that folder");
  const files: SkillFile[] = [];
  const walk = (dir: string) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (entry.name === ".git" || entry.name === ".DS_Store") continue;
      const full = join(dir, entry.name);
      const path = relative(folder, full).split(sep).join("/");
      if (entry.isSymbolicLink())
        throw new Error(`${path} is a symlink, which could lead to files outside the skill`);
      if (entry.isDirectory()) walk(full);
      else if (entry.isFile())
        files.push({
          path,
          content: readFileSync(full),
          executable: (statSync(full).mode & 0o111) !== 0,
        });
    }
  };
  walk(folder);
  return files.sort((a, b) => (a.path < b.path ? -1 : 1));
}

export function skillFolders(root: string) {
  const dir = join(root, SKILLS_DIR);
  if (!existsSync(dir)) return [];
  return readdirSync(dir).filter(
    (name) =>
      !name.startsWith(".") &&
      existsSync(join(dir, name)) &&
      statSync(join(dir, name)).isDirectory(),
  );
}

export function skillDocs(root: string) {
  const files = [...readSkillPaths(root).existing]
    .map((path) => `${path}/SKILL.md`)
    .filter((file) => existsSync(join(root, file)));
  const unique = new Map(files.reverse().map((file) => [realpathSync(join(root, file)), file]));
  return [...unique.values()]
    .reverse()
    .map((file) => ({ file, text: readFileSync(join(root, file), "utf8") }));
}

export const isLinkTo = (path: string, target: string) =>
  (lstatSync(path, { throwIfNoEntry: false })?.isSymbolicLink() ?? false) &&
  readlinkSync(path) === target;

export function removePaths(paths: string[]) {
  for (const path of paths) rmSync(path, { recursive: true });
}
