import { execFileSync } from "node:child_process";
import { labelArgs } from "../../domain/planning/github-files.ts";
import type { Executors } from "../../domain/planning/plan.ts";

export const githubExecutors = {
  "github-repo": ({ name, description, push }, root) => {
    const options = [
      ...(description ? ["--description", description] : []),
      ...(push ? ["--push"] : []),
    ];
    execFileSync(
      "gh",
      ["repo", "create", name, "--private", "--source", root, "--remote", "origin", ...options],
      { stdio: "inherit" },
    );
  },
  "github-labels": ({ labels }, root) => {
    const repo = execFileSync("git", ["config", "--get", "remote.origin.url"], {
      cwd: root,
      encoding: "utf8",
    }).trim();
    for (const label of labels)
      execFileSync("gh", [...labelArgs(label), "--repo", repo, "--force"], {
        cwd: root,
        stdio: ["ignore", "inherit", "inherit"],
      });
  },
} satisfies Partial<Executors>;
