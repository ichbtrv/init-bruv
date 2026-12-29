import type { Config } from "../../domain/config/config.ts";
import {
  type Agent,
  agentCommand,
  type AgentCommit,
  type AgentOutcome,
  AGENTS,
  commitStep,
  isAgent,
} from "../../domain/planning/agents.ts";
import { parseCommands } from "../../domain/planning/ci.ts";
import { GITHUB_FILE_PATHS, parseGithubFiles } from "../../domain/planning/github-files.ts";
import {
  type AnswerKey,
  type AnswerSource,
  answerSources,
  defaultAnswers,
  type InputFlags,
} from "../../domain/planning/inputs.ts";
import { formatPlanJson } from "../../domain/planning/plan-json.ts";
import {
  type Answers,
  type Operation,
  type OperationKind,
  type OperationOf,
  plan,
} from "../../domain/planning/plan.ts";
import type { RepoState } from "../../domain/planning/repo-state.ts";
import { changesSince, type SessionChanges, type Snapshot } from "../../domain/planning/session.ts";
import { parseSkills, skillSources } from "../../domain/planning/skills.ts";
import {
  formatFailures,
  formatPlan,
  formatReport,
  planProblem,
  type SetupReport,
} from "../../domain/planning/summary.ts";
import type { Templates } from "../../domain/planning/template-files.ts";
import { parseBranches } from "../../domain/rules/branches.ts";
import {
  commitMessageProblem,
  INIT_COMMIT_MESSAGE,
  parseDocsChecks,
} from "../../domain/rules/rules.ts";
import { installedAgents, runAgent as startAgent } from "../../infrastructure/agents/agents.ts";
import { isFileOnDisk } from "../../infrastructure/filesystem/project-files.ts";
import { readRepoState } from "../../infrastructure/filesystem/repo-state.ts";
import { templates } from "../../infrastructure/filesystem/templates.ts";
import {
  changedPaths,
  currentBranch,
  git,
  gitList,
  hasCommits,
  headCommit,
} from "../../infrastructure/git/git.ts";
import { ourHooksCheckCommits } from "../../infrastructure/git/hooks.ts";
import { readAfterSession, takeSnapshot } from "../../infrastructure/git/session.ts";
import { runDoctor } from "../doctor/doctor.ts";
import { loadSkill } from "../skills/skills.ts";
import { apply } from "./apply.ts";
import { readConfig } from "./config.ts";

export type RunAgent = (root: string, command: string[]) => AgentOutcome | Promise<AgentOutcome>;

export type SetupFlags = Omit<InputFlags, "fill"> & { fill?: string; gitInit?: boolean };
export type Setup = {
  state: RepoState;
  config: Config;
  answers: Answers;
  sources: Partial<Record<AnswerKey, AnswerSource>>;
  agents: readonly Agent[];
  templates: Templates;
};

type SetupRun = Pick<Setup, "state" | "config" | "answers"> & {
  interactive: boolean;
  dryRun: boolean;
  runAgent?: RunAgent;
  output?: Pick<Console, "log" | "error">;
};

type Session = { agent: string; outcome: AgentOutcome; before: Snapshot | undefined };

const AFTER_APPLY: readonly OperationKind[] = [
  "fill",
  "git-commit",
  "github-repo",
  "github-labels",
];
const HAS_HISTORY = "the repo already has commits";
const NO_CHANGES: SessionChanges = { byAgent: [], heldBack: [], unstaged: [], commits: [] };

export function readSetup(
  root: string,
  { fill, gitInit, ...flags }: SetupFlags,
  { interactive, askGithub }: { interactive: boolean; askGithub?: boolean },
): Setup | { problem: string } {
  if (fill !== undefined && !isAgent(fill))
    return { problem: `--fill takes one of: ${AGENTS.join(", ")}` };
  const branches = flags.protected === undefined ? undefined : parseBranches(flags.protected);
  if (branches && "error" in branches) return { problem: `--protected: ${branches.error}` };
  const docsChecks = parseDocsChecks(flags.docsChecks ?? "");
  if ("error" in docsChecks) return { problem: `--docs-checks: ${docsChecks.error}` };
  if (parseCommands(flags.ciCommands ?? "").some((command) => command.includes("\n")))
    return { problem: "--ci-commands: expected a list of commands, each on one line" };
  const githubFiles = parseGithubFiles(flags.githubFiles ?? "");
  if (githubFiles.error) return { problem: `--github-files: ${githubFiles.error}` };
  if (flags.commitMessage !== undefined) {
    if (!flags.commit)
      return { problem: "--commit-message is for the commit that --commit makes. Add --commit." };
    const messageProblem = commitMessageProblem(flags.commitMessage.trim());
    if (messageProblem) return { problem: `--commit-message: ${messageProblem}` };
  }
  if (flags.commitBranch && !flags.commit)
    return { problem: "--commit-branch is for the commit that --commit makes. Add --commit." };
  const state = readRepoState(root, { askGithub });
  const { config, project, problem } = readConfig(root);
  if (problem) return { problem };
  const outside = skillSources(config.skills);
  const skills = parseSkills(flags.skills ?? "", outside);
  if (skills.error) return { problem: `--skills: ${skills.error}` };
  const inputs: InputFlags = { ...flags, fill };
  const defaults = defaultAnswers(state, inputs, interactive, config, project);
  const outsideSkills = outside
    .filter(({ name }) => interactive || defaults.skills.includes(name))
    .map((source) => loadSkill(root, source));
  const agents = interactive ? installedAgents() : [];
  const answers = { ...defaults, outsideSkills, fill: defaults.fill ?? agents[0] };
  if (answers.context && !answers.fill)
    return {
      problem: `--context is for the agent that fills the docs, and none is chosen. Add --fill <${AGENTS.join("|")}>.`,
    };
  if (!state.isGitRepo && !(gitInit ?? interactive))
    return { problem: "Not a git repository. Run git init first, or re-run with --git-init." };
  return {
    state,
    config,
    answers,
    sources: answerSources(state, inputs, config, project),
    agents,
    templates,
  };
}

export function readPlanJson(
  root: string,
  flags: SetupFlags,
): { json: string } | { problem: string } {
  const interactive = false;
  const setup = readSetup(root, flags, { interactive, askGithub: false });
  if ("problem" in setup) return setup;
  const { state, config, answers } = setup;
  const unread = (answers.outsideSkills ?? []).flatMap((skill) =>
    "problem" in skill
      ? [`The skill ${skill.name} couldn't be read from ${skill.source}: ${skill.problem}`]
      : [],
  );
  if (unread.length)
    return {
      problem: `${unread.join("\n")}\nThe plan needs every chosen skill. Fix the source, or choose others with --skills.`,
    };
  return { json: formatPlanJson(plan(state, answers, { interactive, config, templates })) };
}

export async function runSetup({
  state: { root, ...state },
  config,
  answers,
  interactive,
  dryRun,
  runAgent = startAgent,
  output = console,
}: SetupRun): Promise<{ ok: boolean }> {
  const planned = plan({ root, ...state }, answers, { interactive, config, templates });

  output.log(formatPlan(planned));
  const problem = planProblem(planned);
  if (problem) output.error(`\n${problem}\nNothing was written.`);
  else if (dryRun) output.log("\nDry run: nothing was written.");
  if (problem || dryRun) return { ok: !problem };
  const current = plan(readRepoState(root, { askGithub: false }), answers, {
    interactive,
    config,
    templates,
  });
  if (JSON.stringify(current) !== JSON.stringify(planned)) {
    output.error(
      "\nThe project changed after this plan was made, for example by a commit, a new file or a git setting.\nNothing was written. Run init-bruv again for an up-to-date plan.",
    );
    return { ok: false };
  }

  const { ops } = planned;
  const applied = applyFiles(root, ops);
  const fill = find(ops, "fill");
  const session =
    fill && !applied.failure
      ? await runSession(root, fill, find(ops, "git-commit"), runAgent, output)
      : undefined;
  const report = finalize(root, ops, applied, session, answers);

  output.log(`\n${formatReport(report)}`);
  if (report.failures.length) output.error(`\n${formatFailures(report)}`);
  if (!session) return { ok: !report.failures.length };
  const health = runDoctor(root);
  output.log(`\n${health.text}`);
  return { ok: !report.failures.length && health.ok };
}

const find = <Kind extends OperationKind>(ops: Operation[], kind: Kind) =>
  ops.find((op): op is OperationOf<Kind> => op.kind === kind);
const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error));

function applyFiles(root: string, ops: Operation[]) {
  const done: Operation[] = [];
  try {
    apply(
      root,
      ops.filter(({ kind }) => !AFTER_APPLY.includes(kind)),
      (op) => done.push(op),
    );
    return { done };
  } catch (error) {
    return { done, failure: `Setup stopped early: ${errorText(error)}` };
  }
}

async function runSession(
  root: string,
  { agent, interactive, context }: OperationOf<"fill">,
  commit: AgentCommit | undefined,
  runAgent: RunAgent,
  output: Pick<Console, "log">,
): Promise<Session> {
  let before: Snapshot;
  try {
    before = takeSnapshot(root);
  } catch (error) {
    return {
      agent,
      before: undefined,
      outcome: {
        kind: "failed",
        detail: `wasn't started, because the files it might change couldn't be recorded: ${errorText(error)}`,
      },
    };
  }
  const next = commit ? commitStep(commit) : "shows what to commit";
  output.log(
    interactive
      ? `\nOpening ${agent}. When the docs are filled, quit it: then init-bruv ${next}.\n`
      : `\nRunning ${agent} to fill the docs. Then init-bruv ${next}.\n`,
  );
  return {
    agent,
    before,
    outcome: await runAgent(root, agentCommand({ agent, interactive, context, commit })),
  };
}

function finalize(
  root: string,
  ops: Operation[],
  applied: { done: Operation[]; failure?: string },
  session: Session | undefined,
  { protected: protectedBranches, docsChecks, commit }: Answers,
): SetupReport {
  const failures = applied.failure ? [applied.failure] : [];
  const written = applied.done.flatMap((op) =>
    op.kind === "create" || op.kind === "update" || op.kind === "link" ? [op.path] : [],
  );
  const commitOp = find(ops, "git-commit");
  const repoOp = find(ops, "github-repo");
  const ours = new Set([...written, ...(applied.failure ? [] : (commitOp?.paths ?? []))]);
  if (session?.outcome.kind === "failed")
    failures.push(
      `${session.agent} ${session.outcome.detail}. Some docs may still be unfilled: run it again, or fill them by hand.`,
    );

  let changes = NO_CHANGES;
  let blocker = applied.failure ? "setup stopped early" : undefined;
  if (session?.outcome.kind === "interrupted") {
    blocker = `${session.agent} was interrupted`;
    failures.push(`${session.agent} was interrupted, so init-bruv stopped there.`);
  }
  if (session?.before) {
    try {
      changes = changesSince(session.before, readAfterSession(root, session.before), ours);
    } catch (error) {
      blocker ??= `init-bruv couldn't tell what ${session.agent} changed`;
      failures.push(`Couldn't tell what ${session.agent} changed: ${errorText(error)}`);
    }
  }

  const setupPaths = [...new Set([...ours, ...changes.byAgent])];
  let committed: SetupReport["committed"];
  if (commitOp && !applied.failure) {
    try {
      if (!commitOp.isFirst) {
        if (session?.outcome.kind === "failed") blocker ??= `${session.agent} failed`;
        if (
          !blocker &&
          (currentBranch(root) !== (commitOp.newBranchFrom ?? commitOp.branch) ||
            headCommit(root) !== commitOp.head)
        ) {
          blocker = "the branch or its last commit changed in the meantime";
          failures.push(`Nothing was committed, because ${blocker}.`);
        }
      } else if (hasCommits(root)) blocker ??= HAS_HISTORY;
      else if (currentBranch(root) !== commitOp.branch)
        apply(root, [{ kind: "git-branch", owner: commitOp.owner, branch: commitOp.branch }]);
      if (!blocker) {
        const pending = uncommittedOf(root, setupPaths);
        if (commitOp.isFirst || pending.paths.length + pending.deleted.length > 0) {
          apply(root, [{ ...commitOp, ...pending }]);
          committed = {
            branch: commitOp.branch,
            isNewBranch: commitOp.newBranchFrom !== undefined,
            isFirst: commitOp.isFirst,
            id: git(root, ["rev-parse", "--short", "HEAD"]),
            isChecked: ourHooksCheckCommits(root),
          };
        }
      }
    } catch {
      blocker ??= "the commit failed";
      const isOnNewBranch =
        commitOp.newBranchFrom !== undefined && currentBranch(root) === commitOp.branch;
      failures.push(
        `The commit failed. The reason is above.${isOnNewBranch ? ` You are now on the new branch ${commitOp.branch}.` : ""}`,
      );
    }
  }

  let githubRepo: SetupReport["githubRepo"];
  if (repoOp) {
    const hasOrigin = () => git(root, ["remote", "get-url", "origin"]) !== undefined;
    if (blocker || hasOrigin()) {
      failures.push(
        `The GitHub repo wasn't created, because ${blocker ?? "origin was added in the meantime"}.${hasOrigin() ? "" : ` To create it: gh repo create ${repoOp.name} --private --source . --remote origin`}`,
      );
    } else {
      try {
        apply(root, [repoOp]);
        githubRepo = { name: repoOp.name, pushed: repoOp.push };
      } catch (error) {
        if (hasOrigin()) {
          githubRepo = { name: repoOp.name, pushed: false };
          failures.push("The first push to the GitHub repo failed. The reason is above.");
        } else failures.push(`Creating the GitHub repo failed: ${errorText(error)}`);
      }
    }
  }

  const wroteTemplates = written.some((path) =>
    GITHUB_FILE_PATHS["issue-templates"].includes(path),
  );
  const neededLabels = wroteTemplates
    ? ops.flatMap((op) => ("labels" in op && op.labels) || [])
    : [];
  const labelsOp = find(ops, "github-labels");
  let labelsCreated = false;
  if (labelsOp && neededLabels.length && githubRepo) {
    try {
      apply(root, [labelsOp]);
      labelsCreated = true;
    } catch (error) {
      failures.push(`Creating the GitHub labels failed: ${errorText(error)}`);
    }
  }

  const described = (path: string) => (isFileOnDisk(root, path) ? path : `${path} (deleted)`);
  const branch = currentBranch(root);
  const isOnNewBranch =
    session?.before !== undefined &&
    branch !== undefined &&
    branch !== session.before.branch &&
    !protectedBranches.includes(branch);
  const hasHistory = hasCommits(root);
  const isOnRequestedBranch =
    commitOp !== undefined &&
    !commitOp.isFirst &&
    branch !== undefined &&
    !protectedBranches.includes(branch);
  const uncommitted = uncommittedOf(root, setupPaths);
  const isAnyLeft = uncommitted.paths.length + uncommitted.deleted.length > 0;
  const isLeftToDeveloper = !commitOp && hasHistory && isAnyLeft;
  const nothingToCommit =
    commit && !committed && !blocker && !isAnyLeft ? "nothing changed" : undefined;
  return {
    written,
    skipped: ops.flatMap((op) =>
      op.kind === "skip" ? [{ path: op.path, reason: op.reason }] : [],
    ),
    session: session && {
      ...changes,
      agent: session.agent,
      byAgent: changes.byAgent.map(described),
      heldBack: changes.heldBack.map(described),
    },
    committed,
    blocker: isLeftToDeveloper
      ? HAS_HISTORY
      : commitOp && !committed && blocker
        ? blocker
        : nothingToCommit,
    githubRepo,
    labels: { needed: neededLabels, created: labelsCreated },
    uncommitted: {
      ...uncommitted,
      message: commit?.message ?? INIT_COMMIT_MESSAGE,
      docsChecks,
      needsBranch: hasHistory && !isOnNewBranch && !isOnRequestedBranch,
    },
    failures,
  };
}

function uncommittedOf(root: string, paths: string[]) {
  const hasHead = git(root, ["rev-parse", "-q", "--verify", "HEAD"]) !== undefined;
  const inHead = new Set(
    hasHead ? gitList(root, ["ls-tree", "-r", "-z", "--name-only", "HEAD"]) : [],
  );
  const differs = hasHead ? changedPaths(root, ["HEAD"]) : new Set<string>();
  return {
    paths: paths
      .filter((path) => isFileOnDisk(root, path) && (!inHead.has(path) || differs.has(path)))
      .sort(),
    deleted: paths.filter((path) => !isFileOnDisk(root, path) && inHead.has(path)).sort(),
  };
}
