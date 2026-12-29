import { execFileSync, spawnSync } from "node:child_process";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { afterEach } from "vitest";

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

export function tempDir() {
  const dir = mkdtempSync(join(tmpdir(), "init-bruv-test-"));
  dirs.push(dir);
  return dir;
}

export function tempRepo() {
  const dir = tempDir();
  execFileSync("git", ["init", "-q", "-b", "main"], { cwd: dir });
  return dir;
}

export function run(cwd: string, cmd: string, args: string[], env: Record<string, string> = {}) {
  const r = spawnSync(cmd, args, { cwd, env: { ...process.env, ...env }, encoding: "utf8" });
  return { status: r.status, out: r.stdout + r.stderr };
}

/** The commands the report prints for committing what init left uncommitted, in order. */
export function suggestedCommands(output: string) {
  const [, block = ""] = output.match(/^To commit them:\n((?:\n|  .*(?:\n|$))+)/m) ?? [];
  return block
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);
}

/** Does what the printed advice says: puts the lines under each hook's first line, and creates the hooks that are missing. */
export function followChainingHelp(repo: string, output: string) {
  const blocks = [
    ...output.matchAll(/^( +)(\S+\/(?:pre-commit|commit-msg|pre-push))\n((?:\1  .*(?:\n|$))+)/gm),
  ];
  if (blocks.length !== 3) throw new Error(`expected lines for three hooks in:\n${output}`);
  for (const [, , hook, lines] of blocks) {
    const file = resolve(repo, hook!);
    const [shebang, ...rest] = (
      existsSync(file) ? readFileSync(file, "utf8") : "#!/bin/sh\n"
    ).split("\n");
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, [shebang, lines!.trimEnd(), ...rest].join("\n"));
    chmodSync(file, 0o755);
  }
}
