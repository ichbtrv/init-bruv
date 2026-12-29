import { existsSync, mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { isAbsolute, join, relative, sep } from "node:path";
import { type SkillSource, sourceLabel } from "../../domain/planning/skills.ts";
import { expandHome } from "../filesystem/config-files.ts";
import { readFolder } from "../filesystem/skill-files.ts";
import { checkoutRef, runGit } from "./git.ts";

export function readRepo(
  root: string,
  source: Extract<SkillSource, { git: string }>,
  env: NodeJS.ProcessEnv,
) {
  const temp = mkdtempSync(join(tmpdir(), "init-bruv-skill-"));
  const quiet = { ...env, GIT_TERMINAL_PROMPT: "0" };
  try {
    const clone = join(temp, "repo");
    runGit(root, ["clone", "-q", "--depth", "1", "--", expandHome(source.git, env), clone], quiet);
    if (source.ref) checkoutRef(clone, source.ref, quiet);
    const commit = runGit(clone, ["rev-parse", "--short=7", "HEAD"], quiet);
    const folder = join(clone, source.dir ?? "");
    if (!existsSync(folder)) throw new Error(`there is no folder ${source.dir} in ${source.git}`);
    const inside = relative(realpathSync(clone), realpathSync(folder));
    if (isAbsolute(inside) || inside.split(sep)[0] === "..")
      throw new Error(`${source.dir} leads outside the repository`);
    return { source: `${sourceLabel(source)} (commit ${commit})`, files: readFolder(folder) };
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
}
