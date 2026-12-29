import { spawnSync } from "node:child_process";

export function runShellScript(
  root: string,
  script: string,
  args: string[],
  env: NodeJS.ProcessEnv,
) {
  const { status, stdout } = spawnSync("sh", ["-s", "--", ...args], {
    cwd: root,
    env,
    input: script,
    encoding: "utf8",
  });
  return { status, stdout };
}
