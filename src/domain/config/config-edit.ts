import { isDeepStrictEqual } from "node:util";
import { parseDocument } from "yaml";
import { AGENTS } from "../planning/agents.ts";
import { parseCommands } from "../planning/ci.ts";
import { parseGithubFiles } from "../planning/github-files.ts";
import {
  namedSkills,
  parseSkills,
  type Skill,
  skillName,
  skillSources,
} from "../planning/skills.ts";
import { withoutLogins } from "../references/same-source.ts";
import { parseBranches } from "../rules/branches.ts";
import { DEFAULT_DOCS_MAX_BYTES, parseDocsChecks } from "../rules/rules.ts";
import {
  CONFIG_KEYS,
  type ConfigError,
  type ConfigLayer,
  parseConfig,
  type Reference,
  REFERENCE_KEYS,
} from "./config.ts";

export type Scope = "user" | "project";
export type OptionKey = Exclude<(typeof CONFIG_KEYS)[number], "references">;
export type ConfigSource = {
  scope: Scope;
  file: string;
  text: string | undefined;
  layer: ConfigLayer;
  errors: ConfigError[];
};
export type ConfigSources = Record<Scope, ConfigSource>;
type Option = {
  key: OptionKey;
  label: string;
  unset: string;
  help: string;
  choices?: readonly (string | boolean)[];
};

/** Every single-value option, with what happens when no config file sets it. */
export const OPTIONS: readonly Option[] = [
  {
    key: "protected",
    label: "Protected branches",
    unset: "asks (main, master)",
    help: "Branches the git hooks protect, separated by commas. A project that already has the hooks keeps its own list.",
  },
  {
    key: "github",
    label: "GitHub repo",
    unset: "asks",
    help: "Create a private GitHub repo of the same name as origin.",
    choices: [true, false],
  },
  {
    key: "fill",
    label: "Agent for the docs",
    unset: "asks",
    help: "The agent that fills the TODO(maintainer) items after init.",
    choices: AGENTS,
  },
  {
    key: "docsChecks",
    label: "Docs checks",
    unset: "none",
    help: "Checks that keep the docs easy for an agent to read. Select none to turn them off.",
  },
  {
    key: "docsMaxBytes",
    label: "Docs page limit",
    unset: String(DEFAULT_DOCS_MAX_BYTES),
    help: "The most bytes a page under docs/ can have before the size check fails.",
  },
  {
    key: "architectureChecks",
    label: "Architecture rules",
    unset: "asks (no)",
    help: "Enforce docs/architecture-rules at commit and in CI.",
    choices: [true, false],
  },
  {
    key: "regressionTests",
    label: "Regression tests",
    unset: "asks (no)",
    help: "Check in CI that the tests catch the bugs in regressions/. Needs Vitest.",
    choices: [true, false],
  },
  {
    key: "pushChecks",
    label: "Push checks",
    unset: "asks (no)",
    help: "Run the CI commands, and the checks that otherwise run only in CI, before each push.",
    choices: [true, false],
  },
  {
    key: "ci",
    label: "CI workflow",
    unset: "asks (no)",
    help: "Write a GitHub Actions workflow that runs your commands and the checks.",
    choices: [true, false],
  },
  {
    key: "ciCommands",
    label: "CI commands",
    unset: "found in the project",
    help: "What the CI workflow and the push checks run. Usually only worth setting per project.",
  },
  {
    key: "releases",
    label: "Releases",
    unset: "asks (no)",
    help: "Write a workflow you run by hand, which makes a versioned GitHub Release from the commits.",
    choices: [true, false],
  },
  {
    key: "githubFiles",
    label: "GitHub files",
    unset: "none",
    help: "Issue and PR templates, and workflows that check and label PRs.",
  },
  {
    key: "skills",
    label: "Agent skills",
    unset: "none",
    help: "Procedures for agents, written to .agents/skills/: the built-in ones, or your own from a folder or git repo.",
  },
  {
    key: "name",
    label: "Project name",
    unset: "asks (folder name)",
    help: "The name used in generated files. Usually only worth setting per project.",
  },
  {
    key: "description",
    label: "Description",
    unset: "asks",
    help: "One sentence about the project. Usually only worth setting per project.",
  },
];

/** Options for this app itself, shown under Settings instead of Config. */
export const SETTINGS: readonly Option[] = [
  {
    key: "menuNumbers",
    label: "Numbers in the menu",
    unset: "off",
    help: "Number the menu items, so that a number key opens one.",
    choices: [true, false],
  },
];

/** The value `init` starts from, and the file it comes from. Project wins over user. */
export function effective(key: OptionKey, layers: Record<Scope, ConfigLayer>) {
  for (const scope of ["project", "user"] as const) {
    const value = layers[scope][key];
    if (value !== undefined) return { value, from: scope };
  }
  return undefined;
}

export function formatValue(value: ConfigLayer[OptionKey]) {
  if (value === undefined) return "—";
  if (typeof value === "boolean") return value ? "yes" : "no";
  return Array.isArray(value)
    ? value
        .map((item: string | Skill) => (typeof item === "string" ? item : skillName(item)))
        .join(", ") || "none"
    : String(value);
}

export const referenceLabel = ({ git, path, ref }: Reference) =>
  `${withoutLogins(git ?? path)}${ref ? ` @ ${ref}` : ""}`;

export function setOption(
  layer: ConfigLayer,
  key: OptionKey,
  value: ConfigLayer[OptionKey],
): ConfigLayer {
  const { [key]: _, ...rest } = layer;
  return value === undefined ? rest : { ...rest, [key]: value };
}

export function setReferences(
  layer: ConfigLayer,
  change: (references: Reference[]) => Reference[],
): ConfigLayer {
  const { references = [], ...rest } = layer;
  const next = change(references);
  return next.length ? { ...rest, references: next } : rest;
}

/** Unset, then each choice in turn, then unset again. */
export function nextChoice(
  choices: readonly (string | boolean)[],
  current: ConfigLayer[OptionKey],
) {
  return choices[choices.findIndex((choice) => choice === current) + 1] as ConfigLayer[OptionKey];
}

/** Reads an option typed as text. Empty text means unset. */
export function parseOption(
  key: OptionKey,
  input: string,
  layer: ConfigLayer = {},
): { value: ConfigLayer[OptionKey] } | { error: string } {
  const text = input.trim();
  if (!text) return { value: undefined };
  if (key === "protected") {
    const parsed = parseBranches(text);
    return "error" in parsed ? parsed : { value: parsed.branches };
  }
  if (key === "docsChecks") {
    const parsed = parseDocsChecks(text);
    return "error" in parsed ? parsed : { value: parsed.checks };
  }
  if (key === "githubFiles") {
    const parsed = parseGithubFiles(text);
    return parsed.files ? { value: parsed.files } : { error: parsed.error };
  }
  if (key === "skills") {
    const sources = skillSources(layer.skills);
    const parsed = parseSkills(text, sources);
    return parsed.skills ? { value: namedSkills(parsed.skills, sources) } : { error: parsed.error };
  }
  const raw =
    key === "docsMaxBytes"
      ? Number(text)
      : key === "ciCommands"
        ? parseCommands(text)
        : /^(yes|true)$/i.test(text)
          ? true
          : /^(no|false)$/i.test(text)
            ? false
            : text;
  const typed = key === "name" || key === "description" ? text : raw;
  const { layer: read, errors } = parseConfig(JSON.stringify({ [key]: typed }), "");
  return errors[0] ? { error: `${key} takes ${errors[0].expected}` } : { value: read[key] };
}

export type ReferenceDraft = {
  name: string;
  kind: "path" | "git";
  source: string;
  ref: string;
  about: string;
};

export function draftOf(ref: Reference | undefined): ReferenceDraft {
  return {
    name: ref?.name ?? "",
    kind: ref?.git === undefined ? "path" : "git",
    source: ref?.git ?? ref?.path ?? "",
    ref: ref?.ref ?? "",
    about: ref?.about ?? "",
  };
}

export function parseReference(
  draft: ReferenceDraft,
): { reference: Reference } | { error: string } {
  const name = draft.name.trim();
  if (!draft.source.trim())
    return { error: draft.kind === "git" ? "Enter the git URL" : "Enter the folder path" };
  const raw = {
    name,
    [draft.kind]: draft.source.trim(),
    ...(draft.ref.trim() && { ref: draft.ref.trim() }),
    ...(draft.about.trim() && { about: draft.about.trim() }),
  };
  const { layer, errors } = parseConfig(JSON.stringify({ references: [raw] }), "");
  const reference = layer.references?.[0];
  if (errors[0] || !reference) return { error: `Expected ${errors[0]?.expected ?? "a reference"}` };
  return { reference };
}

const byName = (refs: Reference[] = []) => [...refs].sort((a, b) => a.name.localeCompare(b.name));
const normalized = ({ references, ...rest }: ConfigLayer) => ({
  ...rest,
  references: byName(references),
});

export function sameLayer(a: ConfigLayer, b: ConfigLayer) {
  return isDeepStrictEqual(normalized(a), normalized(b));
}

/** Rewrites only the keys that differ, so the developer's comments and layout stay. */
export function updateConfigText(
  text: string,
  next: ConfigLayer,
): { text: string } | { problem: string } {
  const doc = parseDocument(text);
  const current = parseConfig(text, "").layer;
  for (const { key } of [...OPTIONS, ...SETTINGS]) {
    const value = next[key];
    if (isDeepStrictEqual(value, current[key])) continue;
    if (value === undefined) doc.delete(key);
    else doc.set(key, Array.isArray(value) ? doc.createNode(value, { flow: true }) : value);
  }

  const before = current.references ?? [];
  const after = next.references ?? [];
  if (!after.length) {
    if (before.length) doc.delete("references");
  } else if (!before.length) {
    doc.set("references", doc.createNode(after));
  } else {
    before.forEach((old, i) => {
      const ref = after.find(({ name }) => name === old.name);
      for (const field of ref ? REFERENCE_KEYS : []) {
        if (ref?.[field] === old[field]) continue;
        if (ref?.[field] === undefined) doc.deleteIn(["references", i, field]);
        else doc.setIn(["references", i, field], ref[field]);
      }
    });
    before
      .map((_, i) => i)
      .reverse()
      .filter((i) => !after.some(({ name }) => name === before[i]!.name))
      .forEach((i) => doc.deleteIn(["references", i]));
    for (const ref of after)
      if (!before.some(({ name }) => name === ref.name))
        doc.addIn(["references"], doc.createNode(ref));
  }

  // An emptied file would otherwise end in a literal `{}`.
  const updated = doc
    .toString({ lineWidth: 0, flowCollectionPadding: false })
    .replace(/^\{\}\n?/m, "");
  const check = parseConfig(updated, "");
  if (check.errors.length || !sameLayer(check.layer, next))
    return {
      problem:
        "The config couldn't be updated safely, so nothing was saved. Edit the file by hand.",
    };
  return { text: updated };
}
