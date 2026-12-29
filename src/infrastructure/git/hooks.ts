import { existsSync, readdirSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import type { RepoState } from "../../domain/planning/repo-state.ts";
import {
  callsOurHook,
  HOOKS_DIR,
  type HookName,
  hookVersion,
  isOurHooksPath,
  RUN_CHECKS,
} from "../../domain/rules/rules.ts";
import { isExecutable, readOrEmpty } from "../filesystem/project-files.ts";
import { git } from "./git.ts";

export function readHooksPath(root: string) {
  const path = git(root, ["config", "--type=path", "core.hooksPath"]) || undefined;
  return path && resolve(root, path) === join(root, HOOKS_DIR) ? HOOKS_DIR : path;
}

export function readDefaultHooks(root: string): RepoState["defaultHooks"] {
  const gitDir = git(root, ["rev-parse", "--git-common-dir"]);
  const source =
    gitDir ??
    process.env.GIT_TEMPLATE_DIR ??
    git(root, ["config", "--type=path", "init.templateDir"]);
  return {
    dir: `${gitDir ?? ".git"}/hooks`,
    active: source ? activeHooks(resolve(root, source, "hooks")) : [],
  };
}

export function hooksNotCallingOurs(root: string, dir: string, names: readonly HookName[]) {
  return names.filter((name) => {
    const hook = resolve(root, dir, name);
    return !isExecutable(hook) || !callsOurHook(readOrEmpty(hook), name);
  });
}

export function ourHooksCheckCommits(root: string) {
  const names: HookName[] = ["pre-commit", "commit-msg"];
  const isOurs = (name: HookName) => {
    const hook = join(root, HOOKS_DIR, name);
    const text = readOrEmpty(hook);
    return isExecutable(hook) && (hookVersion(text) !== undefined || text.includes(RUN_CHECKS));
  };
  const dir = readHooksPath(root) ?? readDefaultHooks(root).dir;
  return (
    names.every(isOurs) && (isOurHooksPath(dir) || !hooksNotCallingOurs(root, dir, names).length)
  );
}

function activeHooks(dir: string) {
  if (!existsSync(dir)) return [];
  const isHookName = (name: string) => !name.includes(".");
  const isFile = (file: string) => statSync(file, { throwIfNoEntry: false })?.isFile() ?? false;
  return readdirSync(dir)
    .filter((name) => isHookName(name) && isFile(join(dir, name)) && isExecutable(join(dir, name)))
    .sort();
}
