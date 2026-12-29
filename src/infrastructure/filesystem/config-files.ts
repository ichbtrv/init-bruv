import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import {
  type ConfigFile,
  FORMER_USER_CONFIG_DIR,
  PROJECT_CONFIG_NAMES,
  USER_CONFIG_DIR,
  USER_CONFIG_NAMES,
} from "../../domain/config/config.ts";

function userConfigDir(env: NodeJS.ProcessEnv, name: string = USER_CONFIG_DIR) {
  const home = env.HOME || homedir();
  return join(env.XDG_CONFIG_HOME || join(home, ".config"), name);
}

export function defaultUserConfigPath(env: NodeJS.ProcessEnv = process.env) {
  return join(userConfigDir(env), USER_CONFIG_NAMES[0]);
}

export function configPaths(root: string, env: NodeJS.ProcessEnv = process.env) {
  const userDirs = [USER_CONFIG_DIR, FORMER_USER_CONFIG_DIR].map((name) =>
    userConfigDir(env, name),
  );
  const user = userDirs
    .flatMap((dir) => USER_CONFIG_NAMES.map((n) => join(dir, n)))
    .find(existsSync);
  const project = PROJECT_CONFIG_NAMES.map((n) => join(root, n)).find(existsSync);
  return { user, project };
}

export function readConfigFiles(root: string, env: NodeJS.ProcessEnv = process.env): ConfigFile[] {
  const { user, project } = configPaths(root, env);
  const files: ConfigFile[] = [];
  if (user) files.push({ file: user, scope: "user", text: readFileSync(user, "utf8") });
  if (project) files.push({ file: project, scope: "project", text: readFileSync(project, "utf8") });
  return files;
}

export function expandHome(path: string, env: NodeJS.ProcessEnv = process.env) {
  const home = env.HOME || homedir();
  if (path === "~") return home;
  if (path.startsWith("~/")) return join(home, path.slice(2));
  return path;
}

export const readConfigText = (file: string) =>
  existsSync(file) ? readFileSync(file, "utf8") : undefined;

export function writeConfigText(file: string, text: string, { isNew }: { isNew: boolean }) {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, text, { flag: isNew ? "wx" : "w" });
}
