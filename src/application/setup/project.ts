import { git } from "../../infrastructure/git/git.ts";

export function findRoot(cwd: string) {
  return git(cwd, ["rev-parse", "--show-toplevel"]) ?? cwd;
}
