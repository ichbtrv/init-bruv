import { spawnSync } from "node:child_process";
import { type AgentOutcome, AGENTS } from "../../domain/planning/agents.ts";

export function installedAgents() {
  return AGENTS.filter(
    (agent) =>
      spawnSync("sh", ["-c", 'command -v "$1"', "sh", agent], { stdio: "ignore" }).status === 0,
  );
}

export async function runAgent(root: string, [cmd = "", ...args]: string[]): Promise<AgentOutcome> {
  let interrupted = false;
  const onInterrupt = () => void (interrupted = true);
  process.on("SIGINT", onInterrupt);
  try {
    const { error, status, signal } = spawnSync(cmd, args, { cwd: root, stdio: "inherit" });
    await pendingSignals();
    if (interrupted || signal || status === 130) return { kind: "interrupted" };
    if (error) return { kind: "failed", detail: `couldn't start: ${error.message}` };
    return status === 0
      ? { kind: "finished" }
      : { kind: "failed", detail: `exited with status ${status}` };
  } finally {
    process.off("SIGINT", onInterrupt);
  }
}

const pendingSignals = () => new Promise((resolve) => setImmediate(resolve));
