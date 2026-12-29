import {
  copyFileSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { run, tempDir, tempRepo } from "./helpers.ts";

const repoRoot = join(import.meta.dirname, "..");

vi.setConfig({ testTimeout: 120_000 });

function succeed(cwd: string, cmd: string, args: string[], env: Record<string, string> = {}) {
  const r = run(cwd, cmd, args, env);
  if (r.status !== 0) throw new Error(`${cmd} ${args.join(" ")} exited ${r.status}\n${r.out}`);
  return r.out.trim();
}

/** Keeps pnpm's store and metadata cache, or every install would download each package again. */
function cleanMachine() {
  const home = tempDir();
  return {
    env: {
      HOME: home,
      XDG_CONFIG_HOME: join(home, ".config"),
      PNPM_CONFIG_STORE_DIR: succeed(repoRoot, "pnpm", ["store", "path"]),
      PNPM_CONFIG_CACHE_DIR: succeed(repoRoot, "pnpm", ["cache", "path"]),
    },
    userConfig: join(home, ".config/init-bruv"),
  };
}

const hooksPath = (repo: string) => run(repo, "git", ["config", "core.hooksPath"]).out.trim();

/** Holds what a commit of the working tree would, so uncommitted changes are tested too. */
function cleanClone(env: Record<string, string>) {
  const clone = tempRepo();
  for (const path of succeed(repoRoot, "git", ["ls-files", "-co", "--exclude-standard", "-z"])
    .split("\0")
    .filter(Boolean)) {
    const from = join(repoRoot, path);
    const to = join(clone, path);
    const stat = lstatSync(from, { throwIfNoEntry: false });
    if (!stat) continue;
    mkdirSync(dirname(to), { recursive: true });
    if (stat.isSymbolicLink()) symlinkSync(readlinkSync(from), to);
    else copyFileSync(from, to);
  }
  succeed(clone, "pnpm", ["install", "--prefer-offline", "--frozen-lockfile"], env);
  return clone;
}

describe("installing changes no git hooks or user config", () => {
  it("from a clean clone, until the contributor asks for each", () => {
    const { env, userConfig } = cleanMachine();
    const clone = cleanClone(env);
    expect({
      hooksPath: hooksPath(clone),
      userConfig: existsSync(userConfig),
      built: existsSync(join(clone, "dist")),
    }).toEqual({
      hooksPath: "",
      userConfig: false,
      built: false,
    });

    succeed(clone, "pnpm", ["setup:dev"], env);
    expect(hooksPath(clone)).toBe(".githooks");
    expect(existsSync(userConfig)).toBe(false);

    succeed(clone, "pnpm", ["init-user-config"], env);
    expect(readdirSync(userConfig)).toEqual(["config.yaml"]);
  });

  it("from the packed release, which still ships a working CLI", () => {
    const builder = cleanMachine();
    const clone = cleanClone(builder.env);
    const packed = tempDir();
    succeed(clone, "pnpm", ["pack", "--pack-destination", packed], builder.env);
    const tarball = join(packed, readdirSync(packed)[0]!);

    const { env, userConfig } = cleanMachine();
    const project = tempRepo();
    writeFileSync(join(project, "package.json"), '{"name":"demo","private":true}\n');
    // Linking the dependencies keeps the install off the network.
    const { dependencies } = JSON.parse(readFileSync(join(clone, "package.json"), "utf8")) as {
      dependencies: Record<string, string>;
    };
    const links = Object.keys(dependencies).map(
      (name) => `  ${name}: link:${join(clone, "node_modules", name)}`,
    );
    writeFileSync(join(project, "pnpm-workspace.yaml"), ["overrides:", ...links, ""].join("\n"));
    succeed(project, "pnpm", ["add", "--offline", tarball], env);
    expect({ hooksPath: hooksPath(project), userConfig: existsSync(userConfig) }).toEqual({
      hooksPath: "",
      userConfig: false,
    });

    succeed(project, "pnpm", ["exec", "init-bruv", "init-user-config"], env);
    expect(readdirSync(userConfig)).toEqual(["config.yaml"]);
    expect(hooksPath(project)).toBe("");
  });
});
