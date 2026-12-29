import { createHash, randomBytes } from "node:crypto";
import {
  cpSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  renameSync,
  rmSync,
  statSync,
} from "node:fs";
import { dirname, isAbsolute, join, resolve } from "node:path";
import type { Config, Reference } from "../../domain/config/config.ts";
import {
  refFiles,
  type RefOp,
  type RefResult,
  type RefsState,
  type RefState,
} from "../../domain/references/references.ts";
import { isLocalSource } from "../../domain/references/same-source.ts";
import { REFS_DIR } from "../../domain/rules/rules.ts";
import { expandHome } from "../filesystem/config-files.ts";
import { isLink, replaceFile, safePath, tempPath } from "../filesystem/safe-files.ts";
import { checkoutRef, git, runGit } from "./git.ts";

export function readRefsState(
  root: string,
  config: Config,
  env: NodeJS.ProcessEnv = process.env,
): RefsState {
  const state: RefsState = {};
  for (const ref of config.references) {
    const dest = join(root, REFS_DIR, ref.name);
    const exists = existsSync(dest);
    const isGit = isClone(dest);
    const url =
      ref.git === undefined
        ? localPath(root, ref.path, env)
        : isLocalSource(ref.git)
          ? resolve(root, ref.git)
          : ref.git;
    state[ref.name] = {
      exists,
      isGit,
      url,
      sourceIsGit: ref.git === undefined && existsSync(join(url, ".git")),
      origin: isGit ? readOrigin(dest) : undefined,
      head: isGit ? git(dest, ["rev-parse", "HEAD"]) : undefined,
      pinned: isGit
        ? git(dest, ["rev-parse", "-q", "--verify", "refs/init-bruv/pinned"])
        : undefined,
    };
  }
  return state;
}

function isClone(dest: string) {
  return (
    !isLink(dest) &&
    (lstatSync(join(dest, ".git"), { throwIfNoEntry: false })?.isDirectory() ?? false)
  );
}

function readOrigin(dest: string) {
  return git(dest, ["--git-dir=.git", "config", "--local", "--get", "remote.origin.url"]);
}

export function changedRefFiles(root: string, refs: Reference[], outdated: string[] = []) {
  return refFiles(refs, outdated).flatMap(({ path, content }) => {
    const full = join(root, path);
    const exists = isLink(full) || existsSync(full);
    return exists && !isLink(full) && readFileSync(full, "utf8") === content
      ? []
      : [{ path, content, exists }];
  });
}

function fetchRef(dest: string, op: Extract<RefOp, { kind: "fetch" }>): RefResult["status"] {
  const oldHead = git(dest, ["rev-parse", "HEAD"]);
  runGit(dest, ["config", "--local", "remote.origin.url", op.url]);
  if (op.ref) {
    runGit(dest, ["fetch", "-q", "--depth", "1", "--", "origin", op.ref]);
    runGit(dest, ["-c", "advice.detachedHead=false", "checkout", "-q", "--force", "FETCH_HEAD"]);
  } else {
    runGit(dest, ["fetch", "-q", "--depth", "1", "origin"]);
    runGit(dest, ["reset", "-q", "--hard", "FETCH_HEAD"]);
  }
  runGit(dest, ["update-ref", "refs/init-bruv/pinned", "HEAD"]);
  const newHead = runGit(dest, ["rev-parse", "HEAD"]);
  return oldHead === newHead ? "unchanged" : "updated";
}

export function localPath(root: string, source: string, env: NodeJS.ProcessEnv) {
  const expanded = expandHome(source, env);
  return isAbsolute(expanded) ? expanded : resolve(root, expanded);
}

function copyRef({ source, url }: RefOp, dest: string): RefResult["status"] {
  if (!existsSync(url) || !statSync(url).isDirectory())
    throw new Error(`source ${source} is not a directory`);
  const existed = existsSync(dest);
  const oldSnapshot = existed ? snapshot(dest) : undefined;
  const tmp = tempPath(dirname(dest), "copy");
  try {
    cpSync(url, tmp, { recursive: true });
    const newSnapshot = snapshot(tmp);
    swapDir(tmp, dest);
    return !existed ? "added" : oldSnapshot === newSnapshot ? "unchanged" : "updated";
  } catch (error) {
    rmSync(tmp, { recursive: true, force: true });
    throw error;
  }
}

function swapDir(tmp: string, dest: string) {
  const old = `${dest}.old-${randomBytes(4).toString("hex")}`;
  if (existsSync(dest)) renameSync(dest, old);
  try {
    renameSync(tmp, dest);
  } catch (error) {
    if (existsSync(old) && !existsSync(dest)) renameSync(old, dest);
    throw error;
  }
  rmSync(old, { recursive: true, force: true });
}

function snapshot(dir: string) {
  const hash = createHash("sha256");
  const walk = (current: string) => {
    const entries = readdirSync(current, { withFileTypes: true }).sort((a, b) =>
      a.name.localeCompare(b.name),
    );
    for (const entry of entries) {
      const full = join(current, entry.name);
      hash.update(`${full.slice(dir.length)}\0`);
      if (entry.isDirectory()) walk(full);
      else if (entry.isSymbolicLink()) hash.update(`link:${readlinkSync(full)}`);
      else hash.update(readFileSync(full));
    }
  };
  walk(dir);
  return hash.digest("hex");
}

export const readClone = (dest: string): Pick<RefState, "isGit" | "origin"> => ({
  isGit: isClone(dest),
  origin: readOrigin(dest),
});

export function makeRefsFolder(root: string) {
  const folder = safePath(root, REFS_DIR);
  mkdirSync(folder, { recursive: true });
  return folder;
}

export function readRefFolders(root: string) {
  const folder = join(root, REFS_DIR);
  return existsSync(folder)
    ? readdirSync(folder, { withFileTypes: true })
        .filter((entry) => entry.isDirectory())
        .map(({ name }) => name)
    : [];
}

export function writeRefFiles(root: string, files: { path: string; content: string }[]) {
  for (const { path, content } of files)
    replaceFile(safePath(root, path, { replacesLink: true }), content);
}

export function syncRef(root: string, op: RefOp, dest: string): RefResult["status"] {
  if (op.kind === "copy") return copyRef(op, dest);
  if (op.kind === "fetch") return fetchRef(dest, op);
  const existed = existsSync(dest);
  const tmp = tempPath(dirname(dest), op.name);
  try {
    runGit(root, [
      "clone",
      "-q",
      ...(op.kind === "clone-remote" ? ["--depth", "1"] : []),
      "--",
      op.url,
      tmp,
    ]);
    if (op.ref) checkoutRef(tmp, op.ref);
    runGit(tmp, ["update-ref", "refs/init-bruv/pinned", "HEAD"]);
    swapDir(tmp, dest);
    return existed ? "updated" : "added";
  } catch (error) {
    rmSync(tmp, { recursive: true, force: true });
    throw error;
  }
}
