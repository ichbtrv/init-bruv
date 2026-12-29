import { execFileSync, spawnSync } from "node:child_process";

export function runGit(cwd: string, args: string[], env?: NodeJS.ProcessEnv) {
  try {
    return execFileSync("git", args, {
      cwd,
      env,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    }).trim();
  } catch (error) {
    throw new Error(errorText(error).replace(/^fatal: /, ""));
  }
}

export function checkoutRef(dir: string, ref: string, env?: NodeJS.ProcessEnv) {
  runGit(dir, ["fetch", "-q", "--depth", "1", "--", "origin", ref], env);
  runGit(dir, ["-c", "advice.detachedHead=false", "checkout", "-q", "--force", "FETCH_HEAD"], env);
}

export function errorText(error: unknown) {
  if (error && typeof error === "object") {
    const e = error as { stderr?: Buffer | string; message?: string };
    const text = e.stderr ? e.stderr.toString() : (e.message ?? String(error));
    const line = text
      .split("\n")
      .map((l) => l.trim())
      .find(Boolean);
    if (line) return line;
  }
  return String(error);
}

export function git(root: string, args: string[]) {
  try {
    return execFileSync("git", args, {
      cwd: root,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
      maxBuffer: Infinity,
    }).trim();
  } catch {
    return undefined;
  }
}

export function gitList(
  root: string,
  args: string[],
  { env, input = "" }: { env?: Record<string, string>; input?: string } = {},
) {
  const out = execFileSync("git", args, {
    cwd: root,
    encoding: "utf8",
    env: { ...process.env, ...env },
    input,
    stdio: ["pipe", "pipe", "pipe"],
    maxBuffer: Infinity,
  });
  return out.split("\0").filter(Boolean);
}

export const changedPaths = (root: string, args: string[], env?: Record<string, string>) =>
  new Set(gitList(root, ["diff", "--name-only", "--no-renames", "-z", ...args], { env }));
export const hasCommits = (root: string) =>
  git(root, ["rev-parse", "-q", "--verify", "HEAD"]) !== undefined ||
  Boolean(git(root, ["for-each-ref", "--count=1", "refs/heads"]));
export const localBranches = (root: string) =>
  (git(root, ["for-each-ref", "--format=%(refname:lstrip=2)", "refs/heads"]) ?? "")
    .split("\n")
    .filter(Boolean);
export const currentBranch = (root: string) =>
  git(root, ["symbolic-ref", "--short", "-q", "HEAD"]) || undefined;
export const headCommit = (root: string) =>
  git(root, ["rev-parse", "-q", "--verify", "HEAD"]) || undefined;
export const isGitRepoAt = (root: string) =>
  git(root, ["rev-parse", "--is-inside-work-tree"]) === "true";

export function partialCommitBlocker(root: string) {
  const isUnderWay = (ref: string) => git(root, ["rev-parse", "-q", "--verify", ref]) !== undefined;
  return isUnderWay("MERGE_HEAD")
    ? "merge"
    : isUnderWay("CHERRY_PICK_HEAD")
      ? "cherry-pick"
      : undefined;
}

export function projectFiles(root: string) {
  return (git(root, ["ls-files", "--cached", "--others", "--exclude-standard"]) ?? "")
    .split("\n")
    .filter(Boolean);
}

export function readRevisions(root: string, file: string) {
  const commits = (git(root, ["log", "--format=%H", "--", file]) ?? "").split("\n").filter(Boolean);
  if (!commits.length) return [];
  const { stdout } = spawnSync("git", ["cat-file", "--batch"], {
    cwd: root,
    input: commits.map((commit) => `${commit}:${file}\n`).join(""),
    maxBuffer: Infinity,
  });
  const texts: string[] = [];
  for (let at = 0; at < stdout.length;) {
    const end = stdout.indexOf("\n", at);
    if (end === -1) break;
    const size = stdout.toString("utf8", at, end).match(/ blob (\d+)$/)?.[1];
    if (size !== undefined) texts.push(stdout.toString("utf8", end + 1, end + 1 + Number(size)));
    at = end + 1 + (size === undefined ? 0 : Number(size) + 1);
  }
  return texts;
}
