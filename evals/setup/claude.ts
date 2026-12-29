import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

const TIME_LIMIT_MS = 15 * 60 * 1000;

/** The maintainer's default model and effort. User settings aren't loaded, because they also bring hooks, plugins and rules. */
function modelSettings() {
  const file = join(process.env.CLAUDE_CONFIG_DIR ?? join(homedir(), ".claude"), "settings.json");
  if (!existsSync(file)) return {};
  const { model, effortLevel } = JSON.parse(readFileSync(file, "utf8"));
  return { ...(model && { model }), ...(effortLevel && { effortLevel }) };
}

const SANDBOX = {
  enabled: true,
  failIfUnavailable: true,
  autoAllowBashIfSandboxed: false,
  allowUnsandboxedCommands: false,
};

// Edit, Write and Read stay off the allow-list: acceptEdits already permits them inside the repo, and only there.
const ARGS = [
  "-p",
  "--output-format",
  "stream-json",
  "--verbose",
  "--strict-mcp-config",
  "--no-session-persistence",
  "--setting-sources",
  "project",
  "--permission-mode",
  "acceptEdits",
  "--allowedTools",
  "Bash(git *)",
  "Bash(pnpm *)",
  "Bash(node *)",
  "--disallowedTools",
  "AskUserQuestion",
  "WebFetch",
  "WebSearch",
];

/** Runs Claude Code on one prompt. Throws when the run itself broke, so it is never graded. */
export function runClaude(cwd: string, prompt: string) {
  const settings = JSON.stringify({ ...modelSettings(), sandbox: SANDBOX });
  // The prompt goes through stdin, because --allowedTools takes every argument that follows it.
  const { stdout, stderr, error } = spawnSync("claude", [...ARGS, "--settings", settings], {
    cwd,
    input: prompt,
    encoding: "utf8",
    timeout: TIME_LIMIT_MS,
    maxBuffer: 256 * 1024 * 1024,
  });
  if (error)
    throw new Error(
      `claude didn't finish: ${error.message}. Check that Claude Code is installed; a run may take ${TIME_LIMIT_MS / 60_000} minutes.`,
    );
  const events = stdout
    .split("\n")
    .filter(Boolean)
    .map((line) => JSON.parse(line));
  const result = events.findLast((event) => event.type === "result");
  if (!result || result.is_error || result.subtype !== "success")
    throw new Error(
      `claude failed: ${result?.result ?? (stderr.trim() || "it ended without a result")}`,
    );
  const model: string =
    events.find((event) => event.type === "system" && event.subtype === "init")?.model ?? "unknown";
  return { transcript: stdout, model, costUsd: Number(result.total_cost_usd ?? 0) };
}
