import { ownerColumn, type Ownership } from "../rules/ownership.ts";
import {
  commitCommand,
  SETUP_BRANCH,
  type SetupCommit,
  shellPaths,
  shellQuote,
} from "../rules/rules.ts";
import { type Label, labelCommand } from "./github-files.ts";
import type { Operation, Plan } from "./plan.ts";
import type { SessionChanges } from "./session.ts";
import { wrap } from "./wrap.ts";

export type PlanLine = {
  tag: "git" | "agent" | "create" | "update" | "skip" | "github" | "note" | "stop";
  owner?: Ownership;
  text: string;
};

const PLAN_WIDTH = 76;

export function planCounts({ ops }: Plan) {
  const count = (kind: Plan["ops"][number]["kind"]) => ops.filter((op) => op.kind === kind).length;
  return `create ${count("create") + count("link")} · update ${count("update")} · leave ${count("skip")} as is`;
}

export function planProblem(plan: Plan) {
  return (
    [commitProblem(plan), linkProblem(plan), stagedProblem(plan)].filter(Boolean).join("\n\n") ||
    undefined
  );
}

function commitProblem({ commitConflicts }: Plan) {
  if (!commitConflicts.length) return undefined;
  return [
    "The setup can't be committed here, so init can't go on:",
    ...commitConflicts.map((reason) => `  ${reason}`),
    'Or leave the commit to yourself: turn off "Commit the setup" on the setup page, or leave out --commit.',
  ].join("\n");
}

function linkProblem({ linkConflicts }: Plan) {
  if (!linkConflicts.length) return undefined;
  return [
    "Init doesn't write through symlinks, because they could lead outside the project, so it can't go on:",
    ...linkConflicts.map((path) => `  ${path}`),
    "Replace each link with a real file or folder, then run init again.",
  ].join("\n");
}

function stagedProblem({ stagedConflicts }: Plan) {
  if (!stagedConflicts.length) return undefined;
  return [
    "Init needs to change files that have staged changes, so it can't go on:",
    ...stagedConflicts.map((path) => `  ${path}`),
    "Commit them first, then run init again. Or unstage them, which drops any version that is only staged:",
    `  git reset -- ${shellPaths(stagedConflicts)}`,
  ].join("\n");
}

const labelNames = (labels: readonly Label[]) => labels.map(({ name }) => name).join(", ");

function describe(op: Operation): Pick<PlanLine, "tag" | "text"> {
  switch (op.kind) {
    case "git-init":
      return { tag: "git", text: `init on branch ${op.branch}` };
    case "git-branch":
      return { tag: "git", text: `make ${op.branch} the first branch (no commits yet)` };
    case "git-commit":
      return {
        tag: "git",
        text: `commit ${op.paths.length ? `${op.paths.length} file(s)` : "what the agent changes"} on ${op.newBranchFrom === undefined ? "" : "the new branch "}${op.branch}${op.isFirst ? " as its first commit" : ""}: "${op.message.split("\n")[0]}"`,
      };
    case "fill":
      return {
        tag: "agent",
        text: op.interactive
          ? `open ${op.agent}${op.context ? " with your context" : ""} to fill the TODO(maintainer) items with you; the rest waits until you quit it`
          : `${op.agent} fills the TODO(maintainer) items with the fill-docs skill${op.context ? " and your context" : ""}`,
      };
    case "create":
      return { tag: "create", text: op.source ? `${op.path} (from ${op.source})` : op.path };
    case "link":
      return { tag: "create", text: `${op.path} (link to ${op.target.replace("../../", "")})` };
    case "update":
      return { tag: "update", text: op.path };
    case "skip":
      return { tag: "skip", text: `${op.path} (${op.reason})` };
    case "git-config":
      return { tag: "git", text: `config ${op.key} ${op.value}` };
    case "github-repo":
      return {
        tag: "github",
        text: `create private repo ${op.name} as remote origin${op.push ? ", and push the first commit" : ""}`,
      };
    case "github-labels":
      return { tag: "github", text: `create the labels ${labelNames(op.labels)} in ${op.repo}` };
    case "warn":
      return { tag: "note", text: op.message };
  }
}

export function planLines({ ops }: Pick<Plan, "ops">): PlanLine[] {
  return ops.map((op) => ({ ...("owner" in op && { owner: op.owner }), ...describe(op) }));
}

export function formatPlan(plan: Pick<Plan, "ops">) {
  return planLines(plan)
    .flatMap(({ tag, owner, text }) => {
      const prefix = tag.padEnd(7) + (owner ? ownerColumn(owner) : "");
      const rows = text
        .split("\n")
        .flatMap((line) => (tag === "note" ? [line] : wrap(line, PLAN_WIDTH - prefix.length)));
      return rows.map((row, i) => (i ? " ".repeat(prefix.length) : prefix) + row);
    })
    .join("\n");
}

export type SetupReport = {
  written: string[];
  skipped: { path: string; reason: string }[];
  session: ({ agent: string } & SessionChanges) | undefined;
  committed:
    | {
        branch: string;
        isNewBranch: boolean;
        isFirst: boolean;
        id: string | undefined;
        isChecked: boolean;
      }
    | undefined;
  blocker: string | undefined;
  githubRepo: { name: string; pushed: boolean } | undefined;
  labels: { needed: readonly Label[]; created: boolean };
  uncommitted: SetupCommit & { needsBranch: boolean };
  failures: string[];
};

const listed = (title: string, items: string[]) =>
  items.length ? ["", title, ...items.map((item) => `  ${item}`)] : [];

export function formatReport({
  written,
  skipped,
  session,
  committed,
  blocker,
  githubRepo,
  labels,
  uncommitted,
}: SetupReport) {
  const lines = [
    written.length
      ? `Wrote ${written.length} file(s), skipped ${skipped.length}.`
      : `No files needed writing; left ${skipped.length} as is.`,
    ...listed("Wrote:", written),
    ...listed(
      "Skipped:",
      skipped.map(({ path, reason }) => `${path} (${reason})`),
    ),
    ...(session ? listed(`${session.agent} created or changed:`, session.byAgent) : []),
    ...(session
      ? listed(
          `New commits since ${session.agent} started, none of them made by init-bruv:`,
          session.commits,
        )
      : []),
    "",
  ];
  const left = [...uncommitted.paths, ...uncommitted.deleted];
  if (committed?.isFirst) {
    lines.push(
      `Committed ${written.length ? "them" : "the git hooks"}${session?.byAgent.length ? " with the filled docs" : ""} as the first commit on ${committed.branch}.`,
    );
  } else if (committed) {
    const what = [
      ...(written.length ? ["them"] : []),
      ...(session?.byAgent.length ? ["the filled docs"] : []),
    ].join(" with ");
    lines.push(
      `Committed ${what} on ${committed.isNewBranch ? "the new branch " : ""}${committed.branch} as ${committed.id}.`,
    );
    if (!committed.isChecked)
      lines.push(
        "The init-bruv hooks didn't check this commit, because git doesn't run them here. To see how to run them: init-bruv doctor",
      );
  } else if (left.length) {
    lines.push(blocker ? `Nothing was committed, because ${blocker}.` : "Nothing was committed.");
  } else if (blocker) {
    lines.push(`init-bruv committed nothing, because ${blocker}.`);
  }
  if (left.length) {
    lines.push(
      ...listed("Left uncommitted:", [
        ...uncommitted.paths,
        ...uncommitted.deleted.map((path) => `${path} (deleted)`),
      ]),
      "",
      "To commit them:",
    );
    if (uncommitted.needsBranch) lines.push("", `  git switch -c ${SETUP_BRANCH}`);
    lines.push("", `  ${commitCommand(uncommitted)}`);
  }
  if (session) {
    lines.push(
      ...listed(
        `Also left uncommitted, because they hold work of yours from before ${session.agent} changed them:`,
        session.heldBack,
      ),
    );
    lines.push(
      ...listed(
        "The version you had staged of these files is no longer staged. To stage it again:",
        session.unstaged.map(
          ({ path, mode, oid }) =>
            `git update-index --add --cacheinfo ${mode},${oid},${shellQuote(path)}`,
        ),
      ),
    );
  }
  if (githubRepo)
    lines.push(
      "",
      githubRepo.pushed
        ? `Created the private GitHub repo ${githubRepo.name} and pushed ${committed?.branch}.`
        : `Created the private GitHub repo ${githubRepo.name}. Push a branch with: git push -u origin HEAD`,
    );
  if (labels.created) lines.push(`Created the labels ${labelNames(labels.needed)} in it.`);
  else
    lines.push(
      ...listed(
        "To create the labels the issue templates use, once the project is on GitHub:",
        labels.needed.map(labelCommand),
      ),
    );
  if (!session)
    lines.push(
      "",
      'Fill the TODO(maintainer) items: re-run with --fill claude (or codex), or ask any agent to "use the fill-docs skill".',
    );
  if (committed?.isFirst)
    lines.push(
      "",
      `From now on, start each change on a branch instead of ${committed.branch}: git switch -c feat/<topic>`,
    );
  return lines
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trimEnd();
}

export const formatFailures = ({ failures }: SetupReport) =>
  [
    "Failed:",
    ...failures.map((failure) => `  ${failure}`),
    "Every file written so far was kept.",
  ].join("\n");
