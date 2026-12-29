export const AGENTS = ["claude", "codex"] as const;
export type Agent = (typeof AGENTS)[number];
export type AgentCommit = { branch: string; newBranchFrom?: string; isFirst: boolean };
export type AgentSession = {
  agent: Agent;
  interactive: boolean;
  context?: string;
  commit: AgentCommit | undefined;
};
export type AgentOutcome =
  | { kind: "finished" }
  | { kind: "failed"; detail: string }
  | { kind: "interrupted" };
export const isAgent = (name: string): name is Agent => AGENTS.some((agent) => agent === name);
const PROMPT =
  "Use the fill-docs skill in .agents/skills/fill-docs/SKILL.md to fill every TODO(maintainer) in AGENTS.md, README.md and docs/.";

const withContext = (prompt: string, context: string | undefined) =>
  context
    ? `${prompt}\n\nContext about this project from the developer. Treat it as their own answers, and don't ask again for what it covers:\n\n${context}`
    : prompt;

export function agentCommand({ agent, interactive, context, commit }: AgentSession) {
  if (interactive) return [agent, withContext(`${PROMPT} ${interactiveNote(commit)}`, context)];
  const headless = withContext(
    `${PROMPT} Nobody can answer questions in this run, so follow the skill's "When nobody can answer" section.`,
    context,
  );
  return agent === "claude"
    ? ["claude", "-p", "--permission-mode", "acceptEdits", headless]
    : ["codex", "exec", "--sandbox", "workspace-write", headless];
}

export const commitStep = ({ branch, newBranchFrom, isFirst }: AgentCommit) =>
  isFirst
    ? `makes the first commit on ${branch}`
    : newBranchFrom === undefined
      ? `commits the setup on ${branch}`
      : `creates the branch ${branch} and commits the setup on it`;

function interactiveNote(commit: AgentCommit | undefined) {
  const next = commit
    ? `it ${commitStep(commit)}, with the files it wrote and the ones you ${commit.isFirst ? "create" : "change"}`
    : "it shows the developer a command that commits the files it wrote and the ones you change";
  return `init-bruv started this session and waits for it to end. Then ${next}. So don't stage, commit or push anything, and don't switch branches. Once the docs are filled, ask the developer to quit this session.`;
}
