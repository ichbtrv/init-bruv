import { readFileSync } from "node:fs";
import { join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { describe, expect, it } from "vitest";
import {
  formatValue,
  type OptionKey,
  OPTIONS,
  parseOption,
  SETTINGS,
} from "../src/domain/config/config-edit.ts";
import {
  CONFIG_KEYS,
  formatConfigError,
  loadConfig,
  parseConfig,
  REFERENCE_KEYS,
} from "../src/domain/config/config.ts";
import { AGENTS } from "../src/domain/planning/agents.ts";
import { GITHUB_FILES } from "../src/domain/planning/github-files.ts";
import { FILL_DOCS, SKILL_SOURCE_KEYS, SKILLS } from "../src/domain/planning/skills.ts";
import { BRANCH_PATTERN } from "../src/domain/rules/branches.ts";
import { DOCS_CHECKS } from "../src/domain/rules/rules.ts";
import { FIELDS } from "../src/ui/SetupScreen.tsx";

type Key = (typeof CONFIG_KEYS)[number];
type Node = Record<string, unknown>;
type Rule = (limit: never, value: unknown, node: Node, at: string, broken: Set<string>) => boolean;

const schema = JSON.parse(readFileSync(join(import.meta.dirname, "../schema/config.json"), "utf8"));
const ANNOTATIONS = ["$schema", "$id", "$defs", "title", "description"];

const isObject = (value: unknown): value is Node =>
  typeof value === "object" && value !== null && !Array.isArray(value);
const TYPES: Record<string, (value: unknown) => boolean> = {
  object: isObject,
  array: Array.isArray,
  string: (value) => typeof value === "string",
  boolean: (value) => typeof value === "boolean",
  integer: Number.isInteger,
};
const RULES: Record<string, Rule> = {
  type: (type: string, value) => TYPES[type]!(value),
  enum: (choices: unknown[], value) => choices.includes(value),
  pattern: (pattern: string, value) =>
    typeof value !== "string" || new RegExp(pattern, "u").test(value),
  minimum: (limit: number, value) => typeof value !== "number" || value >= limit,
  maximum: (limit: number, value) => typeof value !== "number" || value <= limit,
  minItems: (limit: number, value) => !Array.isArray(value) || value.length >= limit,
  uniqueItems: (_: true, value) =>
    !Array.isArray(value) ||
    !value.some((item, i) => value.slice(0, i).some((other) => isDeepStrictEqual(item, other))),
  items: (items: Node, value, _, at, broken) =>
    !Array.isArray(value) || value.map((item) => accepts(items, item, at, broken)).every(Boolean),
  required: (keys: string[], value) => !isObject(value) || keys.every((key) => key in value),
  additionalProperties: (_: false, value, { properties = {} }) =>
    !isObject(value) || Object.keys(value).every((key) => key in (properties as Node)),
  properties: (properties: Record<string, Node>, value, _, at, broken) =>
    !isObject(value) ||
    Object.entries(properties)
      .map(([key, node]) => !(key in value) || accepts(node, value[key], at + "/" + key, broken))
      .every(Boolean),
  not: (node: Node, value, _, at, broken) => !accepts(node, value, at, broken),
  anyOf: (nodes: Node[], value, _, at, broken) =>
    nodes.filter((node, i) => accepts(node, value, at + "/" + i, broken)).length > 0,
  oneOf: (nodes: Node[], value, _, at, broken) =>
    nodes.filter((node, i) => accepts(node, value, at + "/" + i, broken)).length === 1,
  $ref: (ref: string, value, _, __, broken) =>
    accepts(schema.$defs[ref.replace("#/$defs/", "")], value, ref, broken),
};

/** The part of JSON Schema that schema/config.json uses. Adds each rule the value breaks to "broken". */
function accepts(node: Node, value: unknown, at = "#", broken = new Set<string>()): boolean {
  const results = Object.entries(node).map(([keyword, limit]) => {
    if (ANNOTATIONS.includes(keyword)) return true;
    const rule = RULES[keyword];
    if (!rule)
      throw new Error("schema/config.json uses " + keyword + ", which this test can't check yet");
    const ok = rule(limit as never, value, node, at + "/" + keyword, broken);
    if (!ok) broken.add(at + "/" + keyword);
    return ok;
  });
  return results.every(Boolean);
}

function rulesIn(node: Node, at = "#"): string[] {
  return Object.entries(node).flatMap(([keyword, limit]) => {
    const here = at + "/" + keyword;
    if (keyword === "properties" || keyword === "$defs")
      return Object.entries(limit as Record<string, Node>).flatMap(([key, child]) =>
        rulesIn(child, here + "/" + key),
      );
    if (ANNOTATIONS.includes(keyword)) return [];
    if (keyword === "anyOf" || keyword === "oneOf")
      return [here, ...(limit as Node[]).flatMap((child, i) => rulesIn(child, here + "/" + i))];
    if (keyword === "items" || keyword === "not") return [here, ...rulesIn(limit as Node, here)];
    return [here];
  });
}

const flag = { valid: [true, false], invalid: ["yes", 1, null] };
const git = "https://x.dev/s.git";
const skill = (fields: Node) => [{ name: "mine", ...fields }];
const reference = (fields: Node) => [{ name: "a", ...fields }];

const CASES: Record<Key, { valid: unknown[]; invalid: unknown[] }> = {
  protected: {
    valid: [["main", "release/v1"], [" main "]],
    invalid: [[], [""], [" "], [1], "main", null, ["main", "release/*"], [" a. "]],
  },
  docsChecks: { valid: [[...DOCS_CHECKS], []], invalid: [["link"], [1], "size", null] },
  docsMaxBytes: {
    valid: [20_000, 1, Number.MAX_SAFE_INTEGER],
    invalid: [0, 1.5, Number.MAX_SAFE_INTEGER + 1, "1", null],
  },
  architectureChecks: flag,
  regressionTests: flag,
  pushChecks: flag,
  ci: flag,
  ciCommands: {
    valid: [["pnpm run test", "just lint"], [], [" a "]],
    invalid: [[""], [" "], ["a\nb"], ["a\n"], [1], "a", null],
  },
  releases: flag,
  githubFiles: { valid: [[...GITHUB_FILES], []], invalid: [["labels"], [1], "pr-size", null] },
  skills: {
    valid: [
      [
        ...SKILLS,
        { name: "mine", path: "~/mine" },
        { name: "theirs", git, ref: "v1", dir: "skills/theirs" },
      ],
      [],
      skill({ git, dir: "a..b/..c" }),
    ],
    invalid: [
      "pr-size",
      null,
      ["unknown"],
      [1],
      ["fill-docs"],
      [{ path: "/x" }],
      [{ name: "Mine", path: "/x" }],
      [{ name: 1, path: "/x" }],
      [{ name: "a--b", path: "/x" }],
      ...[...SKILLS, FILL_DOCS].map((name) => [{ name, path: "/x" }]),
      skill({}),
      skill({ path: "/x", git }),
      skill({ path: "/x", ref: "v1" }),
      skill({ path: "/x", dir: "a" }),
      skill({ path: "/x", branch: "b" }),
      ...["", " ", 1, null].flatMap((bad) => [
        skill({ path: bad }),
        skill({ git: bad }),
        skill({ git, ref: bad }),
        skill({ git, dir: bad }),
      ]),
      ...["-x", "a b", "a\n"].map((ref) => skill({ git, ref })),
      ...["/a", "\\a", "..", "../a", "a/..", "a/../b", "a\\..\\b"].map((dir) =>
        skill({ git, dir }),
      ),
    ],
  },
  github: flag,
  fill: { valid: [...AGENTS], invalid: ["cursor", 1, null] },
  name: { valid: ["demo", ""], invalid: [3, null] },
  description: { valid: ["A demo", ""], invalid: [3, null] },
  menuNumbers: flag,
  references: {
    valid: [
      [
        { name: "a", path: "~/a", ref: "v1", about: "A" },
        { name: "B.c_d-1", git, ref: "v 1", about: "" },
      ],
      [],
    ],
    invalid: [
      "a",
      null,
      ["a"],
      [{ path: "/a" }],
      ...["", "../a", ".a", "a b", "a\n", 1].map((name) => [{ name, path: "/a" }]),
      reference({}),
      reference({ path: "/a", git }),
      reference({ path: "/a", branch: "b" }),
      ...["", " ", 1, null].flatMap((bad) => [
        reference({ path: bad }),
        reference({ git: bad }),
        reference({ git, ref: bad }),
      ]),
      reference({ git, about: 1 }),
    ],
  },
};

/** Harmless, so a run accepts it, but an editor points it out. */
const ONLY_THE_SCHEMA_REJECTS: Partial<Record<Key, unknown>> = {
  protected: ["main", "main"],
  docsChecks: ["size", "size"],
  ciCommands: ["a", "a"],
  githubFiles: ["pr-size", "pr-size"],
  skills: ["test-audit", "test-audit"],
};
/** JSON Schema can't compare one field across the items of a list. */
const ONLY_THE_VALIDATOR_REJECTS: Partial<Record<Key, unknown>> = {
  skills: [
    { name: "a", path: "/a" },
    { name: "a", path: "/b" },
  ],
  references: [
    { name: "a", path: "/a" },
    { name: "a", path: "/b" },
  ],
};
const REPEATED_REFERENCE = [
  { name: "a", path: "/a" },
  { name: "a", path: "/a" },
];

const verdicts = (config: unknown) => ({
  validator: parseConfig(JSON.stringify(config), "").errors.length === 0,
  schema: accepts(schema, config),
});

describe("the config schema and the validator", () => {
  it("know the same keys and choices", () => {
    expect(Object.keys(schema.properties).sort()).toEqual([...CONFIG_KEYS].sort());
    expect(Object.keys(schema.$defs.reference.properties).sort()).toEqual(
      [...REFERENCE_KEYS].sort(),
    );
    expect(Object.keys(schema.$defs.skillSource.properties).sort()).toEqual(
      [...SKILL_SOURCE_KEYS].sort(),
    );
    expect(schema.properties.protected.items.pattern).toBe(BRANCH_PATTERN);
    expect(schema.properties.fill.enum).toEqual([...AGENTS]);
    expect(schema.properties.docsChecks.items.enum).toEqual([...DOCS_CHECKS]);
    expect(schema.properties.githubFiles.items.enum).toEqual([...GITHUB_FILES]);
    expect(schema.properties.skills.items.anyOf[0].enum).toEqual([...SKILLS]);
    expect(schema.$defs.skillSource.properties.name.not.enum).toEqual([...SKILLS, FILL_DOCS]);
  });

  it.each(CONFIG_KEYS)("accept and reject the same values for %s", (key) => {
    for (const value of CASES[key].valid)
      expect(verdicts({ [key]: value }), JSON.stringify(value)).toEqual({
        validator: true,
        schema: true,
      });
    for (const value of CASES[key].invalid)
      expect(verdicts({ [key]: value }), JSON.stringify(value)).toEqual({
        validator: false,
        schema: false,
      });
  });

  it("both reject an unknown key, a list at the top and a repeated reference", () => {
    for (const config of [{ protcted: ["main"] }, ["main"], { references: REPEATED_REFERENCE }])
      expect(verdicts(config)).toEqual({ validator: false, schema: false });
  });

  it("differ only on repeated items", () => {
    for (const [key, value] of Object.entries(ONLY_THE_SCHEMA_REJECTS))
      expect(verdicts({ [key]: value }), key).toEqual({ validator: true, schema: false });
    for (const [key, value] of Object.entries(ONLY_THE_VALIDATOR_REJECTS))
      expect(verdicts({ [key]: value }), key).toEqual({ validator: false, schema: true });
  });

  it("have a value here that breaks each rule of the schema", () => {
    const broken = new Set<string>();
    const configs = CONFIG_KEYS.flatMap((key) =>
      [...CASES[key].valid, ...CASES[key].invalid, ONLY_THE_SCHEMA_REJECTS[key]].map((value) => ({
        [key]: value,
      })),
    );
    for (const config of [...configs, { protcted: 1 }, [], { references: REPEATED_REFERENCE }])
      accepts(schema, config, "#", broken);
    expect(rulesIn(schema).filter((rule) => !broken.has(rule))).toEqual([]);
  });
});

describe("the config merge and editor", () => {
  const full = Object.fromEntries(CONFIG_KEYS.map((key) => [key, CASES[key].valid[0]]));

  it("carry every key", () => {
    expect(loadConfig([{ file: "", text: JSON.stringify(full) }])).toEqual({
      config: full,
      errors: [],
    });
    expect([...OPTIONS, ...SETTINGS].map(({ key }) => key).sort()).toEqual(
      CONFIG_KEYS.filter((key) => key !== "references").sort(),
    );
  });

  it("have every key on the setup page, except the ones left out on purpose", () => {
    const notAsked = ["docsMaxBytes", "menuNumbers", "references"];
    const onlyAsked = ["context"];
    expect(FIELDS.map(({ key }) => key).sort()).toEqual(
      [...CONFIG_KEYS.filter((key) => !notAsked.includes(key)), ...onlyAsked].sort(),
    );
  });

  it.each([...OPTIONS, ...SETTINGS])(
    "offer and read back valid values for $key",
    ({ key, choices }) => {
      const { type, enum: agents } = schema.properties[key];
      expect(choices).toEqual(type === "boolean" ? [true, false] : agents);
      const value = full[key] as Parameters<typeof formatValue>[0];
      expect(parseOption(key satisfies OptionKey, formatValue(value), full)).toEqual({ value });
    },
  );
});

it("names the new key when a config still has the former one", () => {
  const { layer, errors } = parseConfig("safetyTests: true\n", "config.yaml");
  expect(layer).toEqual({});
  expect(errors.map(formatConfigError)).toEqual([
    expect.stringMatching(/safetyTests: expected regressionTests/),
  ]);
});
