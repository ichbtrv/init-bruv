import { join } from "node:path";
import type { Config } from "../../domain/config/config.ts";
import {
  hasOtherSource,
  heldSource,
  planRefLines,
  planRefs,
  previewLine,
  referenceProblem,
  type RefOp,
  type RefResult,
} from "../../domain/references/references.ts";
import { withoutLogins } from "../../domain/references/same-source.ts";
import { REFS_DIR } from "../../domain/rules/rules.ts";
import { pathExists } from "../../infrastructure/filesystem/project-files.ts";
import { safePath } from "../../infrastructure/filesystem/safe-files.ts";
import { errorText } from "../../infrastructure/git/git.ts";
import {
  changedRefFiles,
  makeRefsFolder,
  readClone,
  readRefFolders,
  readRefsState,
  syncRef,
  writeRefFiles,
} from "../../infrastructure/git/references.ts";
import { readConfig } from "../setup/config.ts";

function refFileLines(root: string, config: Config) {
  return changedRefFiles(root, config.references).map(({ path, exists }) =>
    previewLine(exists ? "replace" : "write", path),
  );
}

export function syncReferences(
  root: string,
  { dryRun, env = process.env }: { dryRun: boolean; env?: NodeJS.ProcessEnv },
): { lines: string[]; status: "ok" | "failed" | "invalid" } {
  const { config, problem } = readConfig(root, env);
  if (problem) return { lines: [problem], status: "invalid" };
  if (!config.references.length) return { lines: ["No references configured."], status: "ok" };
  try {
    safePath(root, REFS_DIR);
  } catch (error) {
    return { lines: [errorText(error)], status: "invalid" };
  }
  const ops = planRefs(config, readRefsState(root, config, env));
  if (dryRun) return { lines: [...planRefLines(ops), ...refFileLines(root, config)], status: "ok" };
  const results = applyRefs(root, config, ops);
  return {
    lines: results.map(({ name, status, detail }) =>
      status === "failed" ? `failed ${name}: ${detail ?? "unknown error"}` : `${status} ${name}`,
    ),
    status: results.some(({ status }) => status === "failed") ? "failed" : "ok",
  };
}

export function applyRefs(root: string, config: Config, ops: RefOp[]): RefResult[] {
  const folder = makeRefsFolder(root);
  const results = ops.map((op): RefResult => {
    const dest = safePath(root, `${REFS_DIR}/${op.name}`, { replacesLink: op.kind !== "fetch" });
    try {
      return { name: op.name, status: syncRef(root, op, dest) };
    } catch (error) {
      const left = { ...readClone(dest), url: op.url };
      const stale = hasOtherSource(left)
        ? `; ${REFS_DIR}/${op.name} still holds ${heldSource(left)}`
        : "";
      return {
        name: op.name,
        status: "failed",
        detail: withoutLogins(`${errorText(error)}${stale}`),
      };
    }
  });
  const outdated = results
    .filter(({ name, status }) => status === "failed" && pathExists(join(folder, name)))
    .map(({ name }) => name);
  writeRefFiles(root, changedRefFiles(root, config.references, outdated));
  return results;
}

export function referenceStatuses(
  root: string,
  config: Config,
  env: NodeJS.ProcessEnv = process.env,
): Record<string, string> {
  const state = readRefsState(root, config, env);
  return Object.fromEntries(
    config.references.map((ref) => [
      ref.name,
      (referenceProblem(ref, state[ref.name]!) ?? "synced").replace(/^missing$/, "not synced yet"),
    ]),
  );
}

export function referenceNotes(
  root: string,
  config: Config,
  env: NodeJS.ProcessEnv = process.env,
): string[] {
  const state = readRefsState(root, config, env);
  const notes: string[] = [];
  for (const ref of config.references) {
    const problem = referenceProblem(ref, state[ref.name]!);
    if (problem) notes.push(`${ref.name}: ${problem}; run init-bruv refs`);
  }
  const configured = new Set(config.references.map((ref) => ref.name));
  for (const name of readRefFolders(root)) {
    if (!name.startsWith(".") && !configured.has(name))
      notes.push(`${name}: in ${REFS_DIR}/ but no longer configured`);
  }
  return notes;
}
