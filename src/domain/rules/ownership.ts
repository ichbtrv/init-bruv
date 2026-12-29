import { HOOKS_DIR, hookVersion, MANAGED_SCRIPTS, REFS_DIR, REFS_README } from "./rules.ts";

export type Ownership = "human" | "managed" | "generated" | "external";
export type Replaceable = Extract<Ownership, "managed" | "generated">;

export const REPO_OWNER = "human" satisfies Ownership;

const SCRIPTS = MANAGED_SCRIPTS.map((name) => `${HOOKS_DIR}/${name}`);
const REFS_IGNORE_FILES = [`${REFS_DIR}/.gitignore`, `${REFS_DIR}/.ignore`];

export function ownerOf(path: string, current?: string): Ownership {
  if (path === REFS_README) return "generated";
  if (REFS_IGNORE_FILES.includes(path)) return "managed";
  if (path.startsWith(`${REFS_DIR}/`)) return "external";
  const isOurScript =
    SCRIPTS.includes(path) && (current === undefined || hookVersion(current) !== undefined);
  return isOurScript ? "managed" : "human";
}

export const mayReplace = (owner: Ownership): owner is Replaceable =>
  owner === "managed" || owner === "generated";

export const ownerColumn = (owner: Ownership) => owner.padEnd(10);
