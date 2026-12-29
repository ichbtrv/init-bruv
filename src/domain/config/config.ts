import { parseDocument } from "yaml";
import { AGENTS } from "../planning/agents.ts";
import { parseCommands } from "../planning/ci.ts";
import { GITHUB_FILES, isGithubFile, parseGithubFiles } from "../planning/github-files.ts";
import {
  isShipped,
  namedSkills,
  parseSkills,
  readSkillSource,
  type Skill,
  SKILLS,
  skillSources,
} from "../planning/skills.ts";
import { BRANCH_EXPECTED, isBranchName, parseBranches } from "../rules/branches.ts";
import { DOCS_CHECKS, isDocsCheck, parseDocsChecks } from "../rules/rules.ts";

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

type ConfigKey = (typeof CONFIG_KEYS)[number];
type Report = (key: string | undefined, expected: string, reason?: string) => undefined;
type Reader = {
  fromFile: (value: unknown, err: Report, key: string) => unknown;
  fromText?: (
    text: string,
    layer: { skills?: Skill[] },
  ) => { value: unknown } | { error: string } | { unchecked: unknown };
};

const plainText = {
  fromFile: (value: unknown, err: Report, key: string) =>
    typeof value === "string" ? value : err(key, "a string"),
  fromText: (typed: string) => ({ unchecked: typed }),
};
const yesOrNo = {
  fromFile: (value: unknown, err: Report, key: string) =>
    typeof value === "boolean" ? value : err(key, "a boolean"),
  fromText: (typed: string) => ({
    unchecked: /^(yes|true)$/i.test(typed) ? true : /^(no|false)$/i.test(typed) ? false : typed,
  }),
};

export const READERS = {
  protected: {
    fromFile: (value, err, key) => {
      if (
        !Array.isArray(value) ||
        value.length === 0 ||
        !value.every((b) => typeof b === "string" && b.trim())
      )
        return err(key, "a list of branch names");
      const invalid = value.flatMap((name: string, i) => (isBranchName(name) ? [] : [{ name, i }]));
      for (const { name, i } of invalid)
        err(`${key}[${i}]`, BRANCH_EXPECTED, `${JSON.stringify(name)} isn't one`);
      return invalid.length ? undefined : value.map((b: string) => b.trim());
    },
    fromText: (typed) => {
      const parsed = parseBranches(typed);
      return "error" in parsed ? parsed : { value: parsed.branches };
    },
  },
  docsChecks: {
    fromFile: (value, err, key) =>
      Array.isArray(value) && value.every(isDocsCheck)
        ? value
        : err(key, `a list of: ${DOCS_CHECKS.join(", ")}`),
    fromText: (typed) => {
      const parsed = parseDocsChecks(typed);
      return "error" in parsed ? parsed : { value: parsed.checks };
    },
  },
  docsMaxBytes: {
    fromFile: (value, err, key) =>
      typeof value === "number" && Number.isSafeInteger(value) && value >= 1
        ? value
        : err(key, "a whole number of bytes, 1 or more"),
    fromText: (typed) => ({ unchecked: Number(typed) }),
  },
  architectureChecks: yesOrNo,
  regressionTests: yesOrNo,
  pushChecks: yesOrNo,
  ci: yesOrNo,
  ciCommands: {
    fromFile: (value, err, key) =>
      Array.isArray(value) &&
      value.every((c) => typeof c === "string" && c.trim() && !c.includes("\n"))
        ? value.map((c: string) => c.trim())
        : err(key, "a list of commands, each on one line"),
    fromText: (typed) => ({ unchecked: parseCommands(typed) }),
  },
  releases: yesOrNo,
  githubFiles: {
    fromFile: (value, err, key) =>
      Array.isArray(value) && value.every(isGithubFile)
        ? value
        : err(key, `a list of: ${GITHUB_FILES.join(", ")}`),
    fromText: (typed) => {
      const parsed = parseGithubFiles(typed);
      return parsed.files ? { value: parsed.files } : { error: parsed.error };
    },
  },
  skills: {
    fromFile: parseSkillList,
    fromText: (typed, layer) => {
      const sources = skillSources(layer.skills);
      const parsed = parseSkills(typed, sources);
      return parsed.skills
        ? { value: namedSkills(parsed.skills, sources) }
        : { error: parsed.error };
    },
  },
  github: yesOrNo,
  fill: {
    fromFile: (value, err, key) =>
      AGENTS.find((agent) => agent === value) ?? err(key, `one of: ${AGENTS.join(", ")}`),
    fromText: plainText.fromText,
  },
  name: plainText,
  description: plainText,
  menuNumbers: yesOrNo,
  references: { fromFile: parseReferences },
} satisfies Record<ConfigKey, Reader>;

export type ConfigLayer = {
  [K in ConfigKey]?: ReturnType<(typeof READERS)[K]["fromFile"]>;
};
export type Config = ConfigLayer & { references: Reference[] };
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
  const err: Report = (key, expected, reason) => {
    errors.push({ file, ...(key && { key }), expected, ...(reason && { reason }) });
  };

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
    if (!isConfigKey(key)) {
      err(key, `one of: ${CONFIG_KEYS.join(", ")}`, "unknown key");
      continue;
    }
    setKey(layer, key, READERS[key].fromFile(value, err, key));
  }
  return { layer, errors };
}

function parseSkillList(value: unknown, err: Report) {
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

function parseReferences(value: unknown, err: Report) {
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
    for (const key of CONFIG_KEYS) if (key !== "references") setKey(config, key, layer[key]);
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

const isConfigKey = (key: string): key is ConfigKey =>
  (CONFIG_KEYS as readonly string[]).includes(key);

function setKey<K extends ConfigKey>(layer: ConfigLayer, key: K, value: ConfigLayer[K]) {
  if (value !== undefined) layer[key] = value;
}

function isMapping(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
