import type { Config, Reference } from "../config/config.ts";
import { ownerColumn, ownerOf } from "../rules/ownership.ts";
import { REFS_DIR, REFS_README } from "../rules/rules.ts";
import { sameSource, withoutLogins } from "./same-source.ts";

const REFS_IGNORE = "!*\n";
export type RefState = {
  exists: boolean;
  isGit: boolean;
  url: string;
  sourceIsGit: boolean;
  origin?: string;
  head?: string;
  pinned?: string;
};
export type RefsState = Record<string, RefState>;

export type RefOp =
  | {
      kind: "clone-remote" | "clone-local";
      name: string;
      source: string;
      url: string;
      ref?: string;
      replaces?: string;
    }
  | { kind: "fetch"; name: string; source: string; url: string; ref?: string }
  | { kind: "copy"; name: string; source: string; url: string };

export type RefResult = {
  name: string;
  status: "added" | "updated" | "unchanged" | "failed";
  detail?: string;
};

export function hasOtherSource(st: Pick<RefState, "isGit" | "origin" | "url">) {
  return st.isGit && (st.origin === undefined || !sameSource(st.origin, st.url));
}

export function heldSource({ origin }: Pick<RefState, "origin">) {
  return origin ?? "a clone with no origin";
}

export function refFiles(refs: Reference[], outdated: string[]) {
  if (!refs.length) return [];
  return [
    { path: `${REFS_DIR}/.gitignore`, content: "*\n" },
    { path: `${REFS_DIR}/.ignore`, content: REFS_IGNORE },
    { path: REFS_README, content: refsReadme(refs, outdated) },
  ];
}

export const previewLine = (action: string, path: string, text = path) =>
  `${action.padEnd(9)}${ownerColumn(ownerOf(path))}${text}`;

export function planRefs(config: Config, state: RefsState): RefOp[] {
  return config.references.map((ref): RefOp => {
    const st = state[ref.name]!;
    const base = { name: ref.name, source: ref.git ?? ref.path, url: st.url };
    if (ref.git === undefined && !st.sourceIsGit) return { kind: "copy", ...base };
    const pinned = { ...base, ...(ref.ref && { ref: ref.ref }) };
    if (st.isGit && !hasOtherSource(st)) return { kind: "fetch", ...pinned };
    const replaces = st.isGit ? heldSource(st) : "a folder that is not a clone";
    return {
      kind: ref.git === undefined ? "clone-local" : "clone-remote",
      ...pinned,
      ...(st.exists && { replaces }),
    };
  });
}

export function planRefLines(ops: RefOp[]) {
  return ops.map((op) => {
    const ref = op.kind === "copy" ? "" : op.ref ? ` @ ${op.ref}` : "";
    const replaces = "replaces" in op && op.replaces;
    return withoutLogins(
      previewLine(
        replaces ? "replace" : op.kind === "fetch" ? "update" : "add",
        `${REFS_DIR}/${op.name}`,
        `${op.name}: ${op.source}${ref}${replaces ? ` (was ${replaces})` : ""}`,
      ),
    );
  });
}

export function refsReadme(refs: Reference[], outdated: string[] = []) {
  const rows = refs.map((ref) => {
    const source = "git" in ref && ref.git ? ref.git : (ref as { path: string }).path;
    const cell = (value: string | undefined) => (value ?? "").replaceAll("|", "\\|");
    return `| \`${ref.name}\` | \`${cell(withoutLogins(source))}\` | ${cell(ref.ref)} | ${cell(ref.about)} |`;
  });
  return [
    "# References",
    "",
    "Read-only copies synced by `init-bruv refs`. The tool owns everything in `.references/` and may replace it, including this file. Don't edit or keep anything of your own here; change the source or the config instead.",
    "",
    "| Name | Source | Ref | About |",
    "| --- | --- | --- | --- |",
    ...rows,
    "",
    ...outdated.flatMap((name) => [
      `The last sync of \`${name}\` failed. Its copy may be out of date, or come from an earlier source than the one listed.`,
      "",
    ]),
  ].join("\n");
}

export function referencesSection(refs: Reference[]) {
  if (!refs.length) return "";
  return [
    "## References",
    "",
    "`.references/` holds read-only copies of other repos and docs for you to read. Never edit anything inside it; change the source or the config instead. If it is missing, run `init-bruv refs`. Each entry's source, ref and purpose is in `.references/README.md`.",
    "",
    ...refs.map((ref) => `- \`${ref.name}\`${ref.about ? ` — ${ref.about}` : ""}`),
  ].join("\n");
}

/** What syncing would fix, or undefined when the copy is as configured. */
export function referenceProblem(ref: Reference, st: RefState) {
  if (!st.exists) return "missing";
  if ((ref.git !== undefined || st.sourceIsGit) && !st.isGit)
    return "exists but is not a git clone";
  if (hasOtherSource(st))
    return withoutLogins(
      `cloned from a different source (has ${heldSource(st)}, config has ${st.url})`,
    );
  if (ref.ref && st.isGit && (!st.pinned || st.head !== st.pinned))
    return `not at pinned ref ${ref.ref}`;
  return undefined;
}
