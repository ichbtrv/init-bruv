import { execFileSync } from "node:child_process";
import type { Executors } from "../../domain/planning/plan.ts";
import { literalPath } from "../../domain/rules/rules.ts";

const git = (root: string, ...args: string[]) =>
  execFileSync("git", args, { cwd: root, encoding: "utf8" });

export const gitExecutors = {
  "git-init": ({ branch }, root) => {
    git(root, "init", "-q", "-b", branch);
  },
  "git-branch": ({ branch }, root) => {
    git(root, "symbolic-ref", "HEAD", `refs/heads/${branch}`);
  },
  "git-config": ({ key, value }, root) => {
    git(root, "config", "--local", key, value);
  },
  "git-commit": ({ branch, paths, deleted = [], message, isFirst, newBranchFrom }, root) => {
    if (!paths.length && !deleted.length)
      throw new Error("a commit has to name its files, or git takes everything that is staged");
    if (newBranchFrom !== undefined) git(root, "switch", "-q", "-c", branch);
    const added = paths.map(literalPath);
    const committed = [...added, ...deleted.map(literalPath)];
    try {
      if (added.length) git(root, "add", "-f", "--", ...added);
      execFileSync("git", ["commit", "-q", "-m", message, "--", ...committed], {
        cwd: root,
        stdio: ["ignore", "inherit", "inherit"],
      });
    } catch (error) {
      if (!isFirst) git(root, "reset", "-q", "--", ...committed);
      throw error;
    }
  },
} satisfies Partial<Executors>;
