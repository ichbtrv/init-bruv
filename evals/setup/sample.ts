import { execFileSync } from "node:child_process";
import { cpSync, mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { runSetup } from "../../src/application/setup/lifecycle.ts";
import { defaultAnswers } from "../../src/domain/planning/inputs.ts";
import { readRepoState } from "../../src/infrastructure/filesystem/repo-state.ts";
import type { Case } from "./cases.ts";

export const fixtureDir = (fixture: string) =>
  fileURLToPath(new URL(`../fixtures/${fixture}/`, import.meta.url));

export type Sample = {
  root: string;
  base: string | undefined;
  git: (...args: string[]) => string;
  remove: () => void;
};

/** Copies a fixture into a temp repo without a remote. `base` is its last commit, if it has one. */
export function createSample({ fixture, history }: Pick<Case, "fixture" | "history">): Sample {
  // The sandbox compares real paths, and the macOS temp folder is a symlink.
  const root = realpathSync(mkdtempSync(join(tmpdir(), "init-bruv-eval-")));
  const git = (...args: string[]) =>
    execFileSync("git", args, {
      cwd: root,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    }).trimEnd();
  cpSync(fixtureDir(fixture), root, { recursive: true });
  git("init", "-q", "-b", "main");
  // Without a name in the config, git shows the maintainer's own account name to the agent.
  git("config", "user.name", "Test");
  git("config", "user.email", "test@example.com");
  if (history) {
    git("add", "-A");
    git("commit", "-qm", "feat: first version");
  }
  return {
    root,
    git,
    base: history ? git("rev-parse", "HEAD") : undefined,
    remove: () => rmSync(root, { recursive: true, force: true }),
  };
}

/** Sets the repo up as the CLI does: a developer in the terminal when there are answers, `--yes --fill` when there are none. */
export async function setUp(
  { root }: Sample,
  { answers: facts }: Case,
  runAgent: (prompt: string) => void,
) {
  const interactive = facts !== undefined;
  const state = readRepoState(root);
  await runSetup({
    state,
    config: { references: [] },
    answers: defaultAnswers(state, { fill: "claude", github: false }, interactive),
    interactive,
    dryRun: false,
    runAgent: (_, command) => {
      runAgent([command.at(-1), ...(facts ? [interviewNote(facts)] : [])].join("\n\n"));
      return { kind: "finished" };
    },
    output: { log: () => {}, error: () => {} },
  });
}

const interviewNote = (
  facts: string[],
) => `The developer has to leave, so here are their answers to your interview in advance:

${facts.map((fact) => `- ${fact}`).join("\n")}

Their answer to every other question is "skip for now". Don't wait for a reply: follow the skill to the end, step 4 included. They have no other work for you after that.`;
