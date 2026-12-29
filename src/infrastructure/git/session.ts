import { cpSync, existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import type { AfterSession, Snapshot, StagedEntry } from "../../domain/planning/session.ts";
import { isFileOnDisk } from "../filesystem/project-files.ts";
import { changedPaths, currentBranch, git, gitList } from "./git.ts";

export function takeSnapshot(root: string): Snapshot {
  const { files, edited, nestedRepos } = readWorktree(root);
  const staged = readStaged(root);
  return {
    branch: currentBranch(root),
    tips: `${git(root, ["rev-parse", "-q", "--verify", "HEAD"]) ?? ""}\n${git(root, ["for-each-ref", "--format=%(objectname)", "refs/heads"]) ?? ""}`
      .split("\n")
      .filter(Boolean),
    files,
    unseen: [...ignoredPaths(root), ...nestedRepos],
    staged: staged.filter(({ mode }) => !/^0+$/.test(mode)),
    unsaved: new Set([...staged.map(({ path }) => path), ...edited]),
  };
}

export function readAfterSession(root: string, before: Snapshot): AfterSession {
  return {
    files: readWorktree(root).files,
    index: new Set(gitList(root, ["ls-files", "--stage", "-z"])),
    commits: commitsSince(root, before.tips),
    isOnDisk: (path) => isFileOnDisk(root, path),
  };
}

function readWorktree(root: string) {
  const temp = mkdtempSync(join(tmpdir(), "init-bruv-index-"));
  try {
    const env = { GIT_INDEX_FILE: join(temp, "index") };
    const index = resolve(root, git(root, ["rev-parse", "--git-path", "index"]) ?? ".git/index");
    if (existsSync(index)) cpSync(index, env.GIT_INDEX_FILE, { preserveTimestamps: true });
    const others = gitList(root, ["ls-files", "--others", "--exclude-standard", "-z"], { env });
    const isNestedRepo = (path: string) => path.endsWith("/");
    const untracked = others.filter((path) => !isNestedRepo(path));
    const edited = [...changedPaths(root, [], env), ...untracked];
    gitList(
      root,
      ["update-index", "--info-only", "--add", "--remove", "--replace", "-z", "--stdin"],
      { env, input: edited.map((path) => `${path}\0`).join("") },
    );
    const entries = gitList(root, ["ls-files", "--stage", "-z"], { env }).map(
      (entry) =>
        [entry.slice(entry.indexOf("\t") + 1), entry.slice(0, entry.indexOf("\t"))] as const,
    );
    const isSubmodule = ([, modeAndOid]: readonly [string, string]) =>
      modeAndOid.startsWith("160000 ");
    return {
      files: new Map(entries.filter((entry) => !isSubmodule(entry))),
      edited,
      nestedRepos: [
        ...others.filter(isNestedRepo),
        ...entries.filter(isSubmodule).map(([path]) => `${path}/`),
      ],
    };
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
}

function ignoredPaths(root: string) {
  const ignored = "!! ";
  const status = gitList(root, [
    "--no-optional-locks",
    "status",
    "--porcelain",
    "--no-renames",
    "--untracked-files=all",
    "--ignored=matching",
    "-z",
  ]);
  return status
    .filter((entry) => entry.startsWith(ignored))
    .map((entry) => entry.slice(ignored.length));
}

function readStaged(root: string): StagedEntry[] {
  const fields = gitList(root, ["diff", "--cached", "--raw", "--no-abbrev", "--no-renames", "-z"]);
  return fields.flatMap((field, i) => {
    const [, mode = "", , oid = ""] = field.split(" ");
    return i % 2 ? [] : [{ path: fields[i + 1] ?? "", mode, oid }];
  });
}

function commitsSince(root: string, tips: string[]) {
  const head = git(root, ["rev-parse", "-q", "--verify", "HEAD"]);
  const log = git(root, [
    "log",
    "-n",
    "10",
    "--format=%h %s",
    "--branches",
    ...(head ? [head] : []),
    "--not",
    ...tips,
  ]);
  return log ? log.split("\n") : [];
}
