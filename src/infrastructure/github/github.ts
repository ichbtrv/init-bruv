import { execFileSync } from "node:child_process";

/** Undefined without gh, a login or a network, so setup never depends on them. */
export function readGithubDescription(root: string, origin: string) {
  try {
    const args = ["repo", "view", origin, "--json", "description", "--jq", ".description"];
    return (
      execFileSync("gh", args, {
        cwd: root,
        encoding: "utf8",
        stdio: ["ignore", "pipe", "ignore"],
        timeout: 3000,
      }).trim() || undefined
    );
  } catch {
    return undefined;
  }
}
