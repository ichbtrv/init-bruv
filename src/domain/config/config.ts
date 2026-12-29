import { parseDocument } from "yaml";
import { type Agent, AGENTS } from "../planning/agents.ts";
import { GITHUB_FILES, type GithubFile, isGithubFile } from "../planning/github-files.ts";
import { isShipped, readSkillSource, type Skill, SKILLS } from "../planning/skills.ts";
import { BRANCH_EXPECTED, isBranchName } from "../rules/branches.ts";
import { DOCS_CHECKS, type DocsCheck, isDocsCheck } from "../rules/rules.ts";

export const USER_CONFIG_DIR = "init-bruv";
export const FORMER_USER_CONFIG_DIR = "ichbtrv-init";
export const USER_CONFIG_NAMES = ["config.yaml", "config.yml"] as const;
export const PROJECT_CONFIG_NAMES = [
  ".init-bruv.yaml",
  ".init-bruv.yml",
  ".ichbtrv-init.yaml",
  ".ichbtrv-init.yml",
] as const;
export const CONFIG_KEYS = [
  "protected",
  "docsChecks",
  "docsMaxBytes",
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
  "menuNumbers",
  "references",
] as const;
export const REFERENCE_KEYS = ["name", "path", "git", "ref", "about"] as const;

export type Reference =
  | { name: string; path: string; ref?: string; about?: string; git?: never }
  | { name: string; git: string; ref?: string; about?: string; path?: never };

export type Config = {
  protected?: string[];
  docsChecks?: DocsCheck[];
  docsMaxBytes?: number;
  architectureChecks?: boolean;
  regressionTests?: boolean;
  pushChecks?: boolean;
  ci?: boolean;
  ciCommands?: string[];
  releases?: boolean;
  githubFiles?: GithubFile[];
  skills?: Skill[];
  github?: boolean;
  fill?: Agent;
  name?: string;
  description?: string;
  menuNumbers?: boolean;
  references: Reference[];
};

export type ConfigLayer = Partial<Omit<Config, "references">> & { references?: Reference[] };
export type ConfigError = { file: string; key?: string; expected: string; reason?: string };
export type ConfigFile = { file: string; scope: "user" | "project"; text: string };

export function formatConfigError(error: ConfigError) {
  const where = error.key ? `${error.file}: ${error.key}` : error.file;
  return `${where}: expected ${error.expected}${error.reason ? ` (${error.reason})` : ""}`;
}

export function parseConfig(
  text: string,
  file: string,
): { layer: ConfigLayer; errors: ConfigError[] } {
  const errors: ConfigError[] = [];
  const layer: ConfigLayer = {};
  const err = (key: string | undefined, expected: string, reason?: string) =>
    errors.push({ file, ...(key && { key }), expected, ...(reason && { reason }) });

  const doc = parseDocument(text);
  if (doc.errors.length) {
    const first = doc.errors[0]!;
    const line = first.linePos?.[0]?.line;
    err(undefined, "valid YAML", `${line ? `line ${line}: ` : ""}${first.message.split("\n")[0]}`);
    return { layer, errors };
  }
  const data: unknown = doc.toJS();
  if (data === null || data === undefined) return { layer, errors };
  if (!isMapping(data)) {
    err(undefined, "a mapping at the top level");
    return { layer, errors };
  }

  for (const [key, value] of Object.entries(data)) {
    if (key === "safetyTests") {
      err(key, "regressionTests", "this key was renamed");
      continue;
    }
    if (!(CONFIG_KEYS as readonly string[]).includes(key)) {
      err(key, `one of: ${CONFIG_KEYS.join(", ")}`, "unknown key");
      continue;
    }
    if (key === "protected") {
      if (
        !Array.isArray(value) ||
        value.length === 0 ||
        !value.every((b) => typeof b === "string" && b.trim())
      ) {
        err(key, "a list of branch names");
        continue;
      }
      const invalid = value.flatMap((name: string, i) => (isBranchName(name) ? [] : [{ name, i }]));
      for (const { name, i } of invalid)
        err(`${key}[${i}]`, BRANCH_EXPECTED, `${JSON.stringify(name)} isn't one`);
      if (invalid.length) continue;
      layer.protected = value.map((b: string) => b.trim());
    } else if (key === "docsChecks") {
      if (!Array.isArray(value) || !value.every(isDocsCheck)) {
        err(key, `a list of: ${DOCS_CHECKS.join(", ")}`);
        continue;
      }
      layer.docsChecks = value;
    } else if (key === "githubFiles") {
      if (!Array.isArray(value) || !value.every(isGithubFile)) {
        err(key, `a list of: ${GITHUB_FILES.join(", ")}`);
        continue;
      }
      layer.githubFiles = value;
    } else if (key === "skills") {
      const skills = parseSkillList(value, err);
      if (skills) layer.skills = skills;
    } else if (key === "ciCommands") {
      if (
        !Array.isArray(value) ||
        !value.every((c) => typeof c === "string" && c.trim() && !c.includes("\n"))
      ) {
        err(key, "a list of commands, each on one line");
        continue;
      }
      layer.ciCommands = value.map((c: string) => c.trim());
    } else if (key === "docsMaxBytes") {
      if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 1) {
        err(key, "a whole number of bytes, 1 or more");
        continue;
      }
      layer.docsMaxBytes = value;
    } else if (
      key === "architectureChecks" ||
      key === "regressionTests" ||
      key === "pushChecks" ||
      key === "ci" ||
      key === "releases" ||
      key === "github" ||
      key === "menuNumbers"
    ) {
      if (typeof value !== "boolean") {
        err(key, "a boolean");
        continue;
      }
      layer[key] = value;
    } else if (key === "fill") {
      if (typeof value !== "string" || !(AGENTS as readonly string[]).includes(value)) {
        err(key, `one of: ${AGENTS.join(", ")}`);
        continue;
      }
      layer.fill = value as Agent;
    } else if (key === "name" || key === "description") {
      if (typeof value !== "string") {
        err(key, "a string");
        continue;
      }
      layer[key] = value;
    } else if (key === "references") {
      const refs = parseReferences(value, err);
      if (refs) layer.references = refs;
    }
  }
  return { layer, errors };
}

function parseSkillList(
  value: unknown,
  err: (key: string | undefined, expected: string, reason?: string) => void,
) {
  const expected = `a list of: ${SKILLS.join(", ")}, or a source with a name and a path or git`;
  if (!Array.isArray(value)) return err("skills", expected);
  const skills: Skill[] = [];
  value.forEach((raw, i) => {
    const at = `skills[${i}]`;
    if (isShipped(raw)) return skills.push(raw);
    if (!isMapping(raw)) return err(at, expected);
    const read = readSkillSource(raw);
    if (!("skill" in read)) return err(read.key ? `${at}.${read.key}` : at, read.expected);
    if (skills.some((skill) => typeof skill !== "string" && skill.name === read.skill.name))
      return err(`${at}.name`, "a name no other skill in the list has");
    skills.push(read.skill);
  });
  return skills.length === value.length ? skills : undefined;
}

function parseReferences(
  value: unknown,
  err: (key: string | undefined, expected: string, reason?: string) => void,
) {
  if (!Array.isArray(value)) {
    err("references", "a list of reference objects");
    return undefined;
  }
  const refs: Reference[] = [];
  let ok = true;
  value.forEach((raw, i) => {
    const at = `references[${i}]`;
    if (!isMapping(raw)) {
      err(at, "a mapping");
      ok = false;
      return;
    }
    let itemOk = true;
    for (const key of Object.keys(raw)) {
      if (!(REFERENCE_KEYS as readonly string[]).includes(key)) {
        err(`${at}.${key}`, `one of: ${REFERENCE_KEYS.join(", ")}`, "unknown key");
        itemOk = false;
      }
    }
    const { name, path, git, ref, about } = raw;
    if (typeof name !== "string" || !/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(name)) {
      err(`${at}.name`, "a reference name (letters, digits, . _ -)");
      itemOk = false;
    } else {
      const first = value.findIndex((other) => isMapping(other) && other.name === name);
      if (first < i) {
        err(
          `${at}.name`,
          "a name no other reference in the file has",
          `${name} is already the name of references[${first}]`,
        );
        itemOk = false;
      }
    }
    const hasPath = typeof path === "string" && path.trim() !== "";
    const hasGit = typeof git === "string" && git.trim() !== "";
    if (path !== undefined && !hasPath) {
      err(`${at}.path`, "a non-empty path");
      itemOk = false;
    }
    if (git !== undefined && !hasGit) {
      err(`${at}.git`, "a non-empty repository URL or path");
      itemOk = false;
    }
    if (hasPath === hasGit) {
      err(at, hasPath ? "exactly one of path or git" : "one of path or git");
      itemOk = false;
    }
    if (ref !== undefined && (typeof ref !== "string" || ref.trim() === "")) {
      err(`${at}.ref`, "a tag, branch or commit SHA");
      itemOk = false;
    }
    if (about !== undefined && typeof about !== "string") {
      err(`${at}.about`, "a string");
      itemOk = false;
    }
    if (itemOk) {
      const common = {
        name: name as string,
        ...(typeof ref === "string" && { ref }),
        ...(typeof about === "string" && { about }),
      };
      refs.push(hasGit ? { ...common, git: git as string } : { ...common, path: path as string });
    } else {
      ok = false;
    }
  });
  return ok ? refs : undefined;
}

export function mergeConfigs(layers: ConfigLayer[]): Config {
  const config: Config = { references: [] };
  for (const layer of layers) {
    if (layer.protected !== undefined) config.protected = layer.protected;
    if (layer.docsChecks !== undefined) config.docsChecks = layer.docsChecks;
    if (layer.docsMaxBytes !== undefined) config.docsMaxBytes = layer.docsMaxBytes;
    if (layer.architectureChecks !== undefined)
      config.architectureChecks = layer.architectureChecks;
    if (layer.regressionTests !== undefined) config.regressionTests = layer.regressionTests;
    if (layer.pushChecks !== undefined) config.pushChecks = layer.pushChecks;
    if (layer.ci !== undefined) config.ci = layer.ci;
    if (layer.ciCommands !== undefined) config.ciCommands = layer.ciCommands;
    if (layer.releases !== undefined) config.releases = layer.releases;
    if (layer.githubFiles !== undefined) config.githubFiles = layer.githubFiles;
    if (layer.skills !== undefined) config.skills = layer.skills;
    if (layer.github !== undefined) config.github = layer.github;
    if (layer.fill !== undefined) config.fill = layer.fill;
    if (layer.name !== undefined) config.name = layer.name;
    if (layer.description !== undefined) config.description = layer.description;
    if (layer.menuNumbers !== undefined) config.menuNumbers = layer.menuNumbers;
    for (const ref of layer.references ?? []) {
      const i = config.references.findIndex((r) => r.name === ref.name);
      if (i >= 0) config.references[i] = ref;
      else config.references.push(ref);
    }
  }
  return config;
}

export function loadConfig(files: { file: string; text: string }[]): {
  config: Config;
  errors: ConfigError[];
} {
  const errors: ConfigError[] = [];
  const layers: ConfigLayer[] = [];
  for (const { file, text } of files) {
    const parsed = parseConfig(text, file);
    errors.push(...parsed.errors);
    layers.push(parsed.layer);
  }
  return { config: mergeConfigs(layers), errors };
}

/** What the project's own config sets, without the user's defaults. */
export function projectLayer(files: ConfigFile[]) {
  const project = files.find(({ scope }) => scope === "project");
  return project ? parseConfig(project.text, project.file).layer : {};
}

function isMapping(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
