import type { Config } from "../config/config.ts";
import { referencesSection } from "../references/references.ts";
import {
  mayReplace,
  ownerOf,
  type Ownership,
  type Replaceable,
  REPO_OWNER,
} from "../rules/ownership.ts";
import { refusedLink, withParents } from "../rules/paths.ts";
import {
  ARCHITECTURE_RULES_PATH,
  chainingHelp,
  COMMIT_TYPES,
  type DocsCheck,
  foreignScriptHelp,
  HOOKS_DIR,
  hookVars,
  INIT_COMMIT_MESSAGE,
  isOurHooksPath,
  isScriptNeeded,
  MAX_SUBJECT,
  RUN_CHECKS,
  SAFETY_README_PATH,
  SETUP_BRANCH,
  setupCommitParagraphs,
} from "../rules/rules.ts";
import type { Agent } from "./agents.ts";
import { CI_WORKFLOW_PATH, ciVars } from "./ci.ts";
import {
  GITHUB_FILE_PATHS,
  type GithubFile,
  githubFileVars,
  ISSUE_TEMPLATE_LABELS,
  type Label,
  needsLabelsWorkflow,
} from "./github-files.ts";
import type { RepoState, Script } from "./repo-state.ts";
import { claudeLink, FILL_DOCS, type OutsideSkill, skillDir } from "./skills.ts";
import { render, SCRIPT_FILES, type Templates } from "./template-files.ts";

export type Answers = {
  name: string;
  description: string;
  protected: string[];
  docsChecks: DocsCheck[];
  docsMaxBytes: number;
  architectureChecks: boolean;
  regressionTests: boolean;
  pushChecks: boolean;
  ci: boolean;
  ciCommands: string[];
  releases: boolean;
  githubFiles: GithubFile[];
  skills: string[];
  outsideSkills?: OutsideSkill[];
  github: boolean;
  fill: Agent | undefined;
  context?: string;
  commit?: { message: string; newBranch?: boolean };
};

type PlannedFile = {
  path: string;
  content: string | Uint8Array;
  executable?: true;
  source?: string;
};
type RepoOwner = typeof REPO_OWNER;

export type Operation =
  | { kind: "git-init"; owner: RepoOwner; branch: string }
  | { kind: "git-branch"; owner: RepoOwner; branch: string }
  | ({ kind: "create"; owner: Ownership } & PlannedFile)
  | { kind: "update"; owner: Replaceable; path: string; content: string | Uint8Array }
  | { kind: "link"; owner: Ownership; path: string; target: string }
  | { kind: "skip"; owner: Ownership; path: string; reason: string }
  | { kind: "git-config"; owner: RepoOwner; key: "core.hooksPath"; value: string }
  | { kind: "fill"; owner: RepoOwner; agent: Agent; interactive: boolean; context?: string }
  | { kind: "github-repo"; owner: RepoOwner; name: string; description: string; push: boolean }
  | { kind: "github-labels"; owner: RepoOwner; repo: string; labels: readonly Label[] }
  | {
      kind: "git-commit";
      owner: RepoOwner;
      branch: string;
      newBranchFrom?: string;
      isFirst: boolean;
      head: string | undefined;
      paths: string[];
      deleted?: string[];
      message: string;
    }
  | { kind: "warn"; message: string; labels?: readonly Label[] };

export type OperationKind = Operation["kind"];
export type OperationOf<Kind extends OperationKind> = {
  [K in Kind]: Extract<Operation, { kind: K }>;
}[Kind];
export type Executors = { [Kind in OperationKind]: (op: OperationOf<Kind>, root: string) => void };

const ARCHITECTURE_SECTION = `### Architecture rules

[\`${ARCHITECTURE_RULES_PATH}\`](./${ARCHITECTURE_RULES_PATH}) lists what must not import what, and paths that must not exist, each with its reason. The hooks enforce it. Follow the rule instead of working around it, and never raise a count in \`docs/architecture-baseline\`: known breaks may only shrink.`;

const SAFETY_SECTION = `### Regressions

[\`regressions/\`](./${SAFETY_README_PATH}) lists bugs that must never ship, each with the test that has to catch it. Add one when you write or change code that protects something: login, permissions, signatures, file paths, deletes, payments or git safety. If a bug isn't caught, fix the test, not the entry.`;

export const isCiOff = (
  { ciWorkflow }: Pick<RepoState, "ciWorkflow">,
  { ci }: Pick<Answers, "ci">,
) => !ci && !ciWorkflow;

function stagedConflictsWith(staged: ReadonlySet<string>, paths: string[]) {
  const targets = new Set(paths);
  const targetsAndParents = new Set(paths.flatMap(withParents));
  return [...staged].filter(
    (path) =>
      targetsAndParents.has(path) || withParents(path).some((parent) => targets.has(parent)),
  );
}

type SkillPaths = Pick<RepoState, "existing" | "linksAllSkills">;

const skip = (path: string): Operation => ({
  kind: "skip",
  owner: ownerOf(path),
  path,
  reason: "exists",
});

function fileOp(existing: ReadonlySet<string>, file: PlannedFile, script?: Script): Operation {
  const { path, content } = file;
  const owner = ownerOf(path, script?.content);
  if (!existing.has(path)) return { kind: "create", owner, ...file };
  if (!mayReplace(owner))
    return { kind: "skip", owner, path, reason: script ? "not managed by init-bruv" : "exists" };
  if (script?.executable && script.content === content)
    return { kind: "skip", owner, path, reason: "up to date" };
  return { kind: "update", owner, path, content };
}

const linkOp = (state: SkillPaths, name: string): Operation => {
  const link = claudeLink(name);
  return state.linksAllSkills || state.existing.has(link.path)
    ? skip(link.path)
    : { kind: "link", owner: ownerOf(link.path), ...link };
};

export function planSkills(
  state: SkillPaths,
  { skills, outsideSkills = [] }: Pick<Answers, "skills" | "outsideSkills">,
  templates: Pick<Templates, "skills">,
): Operation[] {
  const isChosen = ({ name }: { name: string }) => skills.includes(name);
  const shipped = templates.skills
    .filter(isChosen)
    .flatMap(({ name, files }): Operation[] => [
      ...files.map(({ path, body }) => fileOp(state.existing, { path, content: body })),
      linkOp(state, name),
    ]);
  const outside = outsideSkills.filter(isChosen).flatMap((skill): Operation[] => {
    const dir = skillDir(skill.name);
    if (state.existing.has(dir)) return [skip(dir), linkOp(state, skill.name)];
    if ("problem" in skill)
      return [
        {
          kind: "warn",
          message: `The skill ${skill.name} was left out, because ${skill.source} couldn't be read: ${skill.problem}\nOnce that is fixed: init-bruv skills add ${skill.name}`,
        },
      ];
    return [
      ...skill.files.map(({ path, content, executable }) =>
        fileOp(state.existing, {
          path: `${dir}/${path}`,
          content,
          source: skill.source,
          ...(executable && { executable }),
        }),
      ),
      linkOp(state, skill.name),
    ];
  });
  return [...shipped, ...outside];
}

const projectVars = (state: RepoState, answers: Answers, config: Config) => ({
  name: answers.name,
  description:
    answers.description.trim() ||
    `TODO(maintainer): One or two sentences: what ${answers.name} is, what it's built on, and who it serves.`,
  protected: answers.protected.map((b) => `\`${b}\``).join(", "),
  rules: SCRIPT_FILES.filter((f) => state.existing.has(f))
    .map((f) => `${f} docs/internals/03_scripts.md`)
    .join("\n"),
  maxSubject: String(MAX_SUBJECT),
  commitTypes: COMMIT_TYPES.map((type) => `\`${type}\``).join(", "),
  architecture: answers.architectureChecks ? ARCHITECTURE_SECTION : "",
  safety: answers.regressionTests ? SAFETY_SECTION : "",
  // An active rule would block the commit that adds it in a project that still has the file.
  glossaryRule: `${state.existing.has("GLOSSARY.md") ? "# " : ""}no-path GLOSSARY.md the only glossary is docs/internals/00_glossary.md`,
  references: referencesSection(config.references),
});

function projectFileOp(
  { existing }: Pick<RepoState, "existing">,
  { path, body }: Templates["human"][number],
  vars: Record<string, string>,
) {
  return fileOp(existing, {
    path,
    content: render(body, vars)
      .replace(/\n{3,}/g, "\n\n")
      .replace(/\n+$/, "\n"),
  });
}

function planDocs(
  state: RepoState,
  answers: Answers,
  templates: Templates,
  vars: Record<string, string>,
): Operation[] {
  return [
    ...templates.human,
    ...(answers.architectureChecks ? [templates.architectureRules] : []),
    ...(answers.regressionTests ? [templates.safetyReadme] : []),
    ...(answers.releases ? templates.release : []),
  ].map((file) => projectFileOp(state, file, vars));
}

const chosenGithubFiles = ({ githubFiles }: Answers, templates: Templates) =>
  templates.githubFiles.filter(({ name }) => githubFiles.includes(name));

const bringsLabels = (state: RepoState, answers: Answers) =>
  needsLabelsWorkflow(answers.githubFiles, { ciOff: isCiOff(state, answers) });

function planGithubFiles(
  state: RepoState,
  answers: Answers,
  templates: Templates,
  vars: Record<string, string>,
): Operation[] {
  const githubVars = githubFileVars(answers);
  return [
    ...chosenGithubFiles(answers, templates).flatMap(({ name, files }) =>
      state.githubTemplates[name] ? [] : files,
    ),
    ...(bringsLabels(state, answers) ? [templates.labels] : []),
  ].map(({ path, body }) => projectFileOp(state, { path, body: render(body, githubVars) }, vars));
}

// A second set beside the project's own would show up twice on GitHub, or hide theirs.
function skipOwnGithubTemplates(
  state: RepoState,
  answers: Answers,
  templates: Templates,
): Operation[] {
  return chosenGithubFiles(answers, templates).flatMap(({ name }) => {
    const path = state.githubTemplates[name];
    return path ? [skip(path)] : [];
  });
}

function planCi(state: RepoState, answers: Answers, templates: Templates): Operation[] {
  if (!answers.ci) return [];
  if (!state.ciWorkflow)
    return [
      fileOp(state.existing, {
        path: CI_WORKFLOW_PATH,
        content: render(templates.ciWorkflow.body, ciVars(state.ci, answers)),
      }),
    ];
  const { path, text } = state.ciWorkflow;
  if (text.includes(RUN_CHECKS)) return [skip(path)];
  return [
    skip(path),
    {
      kind: "warn",
      message: `${path} is your own, so it was left alone. To run the checks in CI too, add this step to it: sh ${RUN_CHECKS} --all`,
    },
  ];
}

function planHookScripts(state: RepoState, answers: Answers, templates: Templates): Operation[] {
  return templates.hooks
    .filter(({ path }) => isScriptNeeded(path, answers) || state.existing.has(path))
    .flatMap(({ path, body }): Operation[] => {
      const op = fileOp(
        state.existing,
        { path, content: render(body, hookVars(answers)), executable: true },
        state.scripts.get(path),
      );
      return op.kind === "skip" && !mayReplace(op.owner)
        ? [op, { kind: "warn", message: foreignScriptHelp(path) }]
        : [op];
    });
}

function planHooksPath(state: Pick<RepoState, "hooksPath" | "defaultHooks">): Operation[] {
  const { dir: defaultHooksDir, active: ownHooks } = state.defaultHooks;
  if (state.hooksPath === undefined && ownHooks.length)
    return [
      {
        kind: "warn",
        message: [
          `${defaultHooksDir} has hooks of your own (${ownHooks.join(", ")}). Setting core.hooksPath would turn them off, so it was left unset.`,
          ...chainingHelp(defaultHooksDir),
        ].join("\n"),
      },
    ];
  if (state.hooksPath === undefined)
    return [{ kind: "git-config", owner: REPO_OWNER, key: "core.hooksPath", value: HOOKS_DIR }];
  if (isOurHooksPath(state.hooksPath)) return [];
  return [
    {
      kind: "warn",
      message: [
        `core.hooksPath is already '${state.hooksPath}', so it was left alone.`,
        ...chainingHelp(state.hooksPath),
      ].join("\n"),
    },
  ];
}

function planGithubRepo(
  state: RepoState,
  answers: Answers,
  { written, push }: { written: string[]; push: boolean },
): Operation[] {
  const ops: Operation[] = [];
  const createsRepo = answers.github && !state.hasOrigin;
  if (answers.github && state.hasOrigin)
    ops.push({
      kind: "warn",
      message: "Remote origin already exists, so no GitHub repo was created.",
    });
  const repo = githubRepoName(answers.name);
  if (createsRepo)
    ops.push({
      kind: "github-repo",
      owner: REPO_OWNER,
      name: repo,
      description: answers.description.trim(),
      push,
    });
  const labels = ISSUE_TEMPLATE_LABELS;
  if (
    !bringsLabels(state, answers) &&
    written.some((path) => GITHUB_FILE_PATHS["issue-templates"].includes(path))
  ) {
    ops.push(
      createsRepo
        ? { kind: "github-labels", owner: REPO_OWNER, repo, labels }
        : {
            kind: "warn",
            message: `The issue templates use the labels ${labels.map(({ name }) => name).join(", ")}. This run doesn't create them; its report prints the commands that do.`,
            labels,
          },
    );
  }
  return ops;
}

export function setupCommitTarget(
  { headBranch }: Pick<RepoState, "headBranch">,
  answers: Pick<Answers, "protected" | "commit">,
): { branch: string; newBranchFrom?: string } | undefined {
  if (headBranch === undefined) return undefined;
  return answers.commit?.newBranch && answers.protected.includes(headBranch)
    ? { branch: SETUP_BRANCH, newBranchFrom: headBranch }
    : { branch: headBranch };
}

function newBranchConflicts(branches: string[], protectedBranches: string[]) {
  const orSwitch = "or switch to an unprotected branch.";
  if (protectedBranches.includes(SETUP_BRANCH))
    return [
      `The new branch ${SETUP_BRANCH} would be protected too. Take it off that list, ${orSwitch}`,
    ];
  if (branches.includes(SETUP_BRANCH))
    return [
      `The branch ${SETUP_BRANCH} already exists, and may hold work of yours. Merge and delete it, ${orSwitch}`,
    ];
  return branches
    .filter((branch) => {
      const name = branch.toLowerCase();
      return withParents(SETUP_BRANCH).includes(name) || withParents(name).includes(SETUP_BRANCH);
    })
    .map(
      (branch) =>
        `The new branch ${SETUP_BRANCH} would clash with your branch ${branch}. Rename yours, ${orSwitch}`,
    );
}

function commitConflictsOf(
  state: Pick<RepoState, "headBranch" | "branches" | "partialCommitBlockedBy">,
  answers: Pick<Answers, "protected" | "commit">,
) {
  const { headBranch, branches, partialCommitBlockedBy } = state;
  const { protected: protectedBranches } = answers;
  const switchCommand = `git switch -c ${SETUP_BRANCH}`;
  const createsBranch = setupCommitTarget(state, answers)?.newBranchFrom !== undefined;
  return [
    ...(partialCommitBlockedBy
      ? [
          `A ${partialCommitBlockedBy} is in progress, and git can't commit only some files until it ends. Finish or abort it first.`,
        ]
      : []),
    ...(headBranch === undefined && !partialCommitBlockedBy
      ? [
          `HEAD is detached, so the commit would be on no branch. Switch to another branch first: ${switchCommand}`,
        ]
      : []),
    ...(createsBranch ? newBranchConflicts(branches, protectedBranches) : []),
    ...(!createsBranch && headBranch !== undefined && protectedBranches.includes(headBranch)
      ? [
          `${headBranch} is a protected branch. Add --commit-branch to commit on a new branch, or switch to another one first: ${switchCommand}`,
        ]
      : []),
  ];
}

export function plan(
  state: RepoState,
  answers: Answers,
  {
    interactive,
    templates,
    config = { references: [] },
  }: { interactive: boolean; templates: Templates; config?: Config },
): Plan {
  const ops: Operation[] = [];
  // Only a repo with no commits gets the init commit, and it lands on the main protected branch:
  // committing it on a feature branch would make that branch the repo's first and default branch.
  const unborn = !state.isGitRepo || !state.hasCommits;
  const onProtected =
    state.headBranch !== undefined && answers.protected.includes(state.headBranch);
  const branch = (onProtected && state.headBranch) || (answers.protected[0] ?? "main");
  if (!state.isGitRepo) ops.push({ kind: "git-init", owner: REPO_OWNER, branch });
  else if (unborn && branch !== state.headBranch)
    ops.push({ kind: "git-branch", owner: REPO_OWNER, branch });

  const vars = projectVars(state, answers, config);
  const hookScripts = planHookScripts(state, answers, templates);
  ops.push(
    ...planDocs(state, answers, templates, vars),
    ...planGithubFiles(state, answers, templates, vars),
    linkOp(state, FILL_DOCS),
    ...planSkills(state, answers, templates),
    ...skipOwnGithubTemplates(state, answers, templates),
    ...planCi(state, answers, templates),
    ...hookScripts,
    fileOp(state.existing, {
      path: templates.hookAttributes.path,
      content: templates.hookAttributes.body,
    }),
    ...planHooksPath(state),
  );

  if (state.existing.has("GLOSSARY.md")) {
    ops.push({
      kind: "warn",
      message:
        "Root GLOSSARY.md left alone. The glossary belongs in docs/internals/00_glossary.md; move its terms there.",
    });
  }
  if (unborn && state.existing.has(".gitignore")) {
    ops.push({
      kind: "warn",
      message:
        "Your .gitignore isn't in the first commit, because init never commits files you already had. Commit it yourself.",
    });
  }
  const unchangedScripts = hookScripts.flatMap((op) =>
    op.kind === "skip" && mayReplace(op.owner) ? [op.path] : [],
  );
  const written = ops.flatMap((op) =>
    op.kind === "create" || op.kind === "update" || op.kind === "link" ? [op.path] : [],
  );
  const toCommit = unborn ? [...written, ...unchangedScripts] : written;
  const commitsFirst = unborn && toCommit.length > 0;
  const commitsOnRequest =
    !unborn && answers.commit !== undefined && (toCommit.length > 0 || answers.fill !== undefined);
  const commitConflicts = commitsOnRequest ? commitConflictsOf(state, answers) : [];
  const commitTarget = commitsFirst
    ? { branch }
    : commitsOnRequest
      ? setupCommitTarget(state, answers)
      : undefined;
  const scriptsStagedDifferently = commitsFirst
    ? unchangedScripts.filter((path) => state.unstagedScripts.has(path))
    : [];
  const stagedConflicts = stagedConflictsWith(state.stagedPaths, [
    ...written,
    ...scriptsStagedDifferently,
  ]);
  const linkConflicts = [
    ...new Set(
      written.flatMap((path) => refusedLink(path, (parent) => state.links.has(parent)) ?? []),
    ),
  ];
  const context = answers.context?.trim();
  if (answers.fill)
    ops.push({
      kind: "fill",
      owner: REPO_OWNER,
      agent: answers.fill,
      interactive,
      ...(context && { context }),
    });
  if (commitTarget) {
    const message = answers.commit?.message ?? INIT_COMMIT_MESSAGE;
    ops.push({
      kind: "git-commit",
      owner: REPO_OWNER,
      ...commitTarget,
      isFirst: commitsFirst,
      head: state.headCommit,
      paths: toCommit,
      message: commitsFirst
        ? message
        : setupCommitParagraphs({ message, docsChecks: answers.docsChecks }).join("\n\n"),
    });
  }
  ops.push(...planGithubRepo(state, answers, { written, push: commitsFirst }));
  return { ops, stagedConflicts, linkConflicts, commitConflicts };
}

export type Plan = {
  ops: Operation[];
  stagedConflicts: string[];
  linkConflicts: string[];
  commitConflicts: string[];
};

export function githubRepoName(name: string) {
  return name.replace(/^@[^/]+\//, "").replace(/[^A-Za-z0-9._-]+/g, "-");
}
