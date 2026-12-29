import { join } from "node:path";
import {
  type ConfigSource,
  type ConfigSources,
  type Scope,
  updateConfigText,
} from "../../domain/config/config-edit.ts";
import {
  type Config,
  type ConfigLayer,
  formatConfigError,
  loadConfig,
  parseConfig,
  PROJECT_CONFIG_NAMES,
  projectLayer,
} from "../../domain/config/config.ts";
import {
  configPaths,
  defaultUserConfigPath,
  readConfigFiles,
  readConfigText,
  writeConfigText,
} from "../../infrastructure/filesystem/config-files.ts";
import { readUserConfigTemplate } from "../../infrastructure/filesystem/templates.ts";

export function readConfig(
  root: string,
  env: NodeJS.ProcessEnv = process.env,
): { config: Config; project: ConfigLayer; problem?: string } {
  const files = readConfigFiles(root, env);
  const { config, errors } = loadConfig(files);
  return {
    config,
    project: projectLayer(files),
    ...(errors.length && { problem: errors.map(formatConfigError).join("\n") }),
  };
}

export function readConfigSources(
  root: string,
  env: NodeJS.ProcessEnv = process.env,
): ConfigSources {
  const found = configPaths(root, env);
  const read = (scope: Scope, file: string): ConfigSource => {
    const text = readConfigText(file);
    return { scope, file, text, ...parseConfig(text ?? "", file) };
  };
  return {
    user: read("user", found.user ?? defaultUserConfigPath(env)),
    project: read("project", found.project ?? join(root, PROJECT_CONFIG_NAMES[0])),
  };
}

export function saveConfig(
  source: ConfigSource,
  next: ConfigLayer,
): { file: string } | { problem: string } {
  if (source.errors.length)
    return { problem: `${source.file} has errors. Fix them by hand first.` };
  if (readConfigText(source.file) !== source.text)
    return { problem: `${source.file} changed since it was opened, so nothing was saved.` };
  const updated = updateConfigText(source.text ?? "", next);
  if ("problem" in updated) return updated;
  writeConfigText(source.file, updated.text, { isNew: source.text === undefined });
  return { file: source.file };
}

export function createUserConfig(root: string, { dryRun }: { dryRun: boolean }) {
  const existing = configPaths(root).user;
  if (existing) return { path: existing, exists: true };
  const path = defaultUserConfigPath();
  if (!dryRun) writeConfigText(path, readUserConfigTemplate(), { isNew: true });
  return { path, exists: false };
}
