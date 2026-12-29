import { Box, Text, useInput, useWindowSize } from "ink";
import { type ReactNode, useState } from "react";
import type { Setup } from "../application/setup/lifecycle.ts";
import { addsWorkflow, GITHUB_FILES } from "../domain/planning/github-files.ts";
import type { AnswerKey } from "../domain/planning/inputs.ts";
import { type Answers, isCiOff, plan, setupCommitTarget } from "../domain/planning/plan.ts";
import { type OutsideSkill, type SkillRequest, SKILLS } from "../domain/planning/skills.ts";
import { planCounts, type PlanLine, planLines, planProblem } from "../domain/planning/summary.ts";
import { wrap } from "../domain/planning/wrap.ts";
import { parseBranches } from "../domain/rules/branches.ts";
import { ownerColumn } from "../domain/rules/ownership.ts";
import { INIT_COMMIT_MESSAGE, RELEASE_WORKFLOW_PATH } from "../domain/rules/rules.ts";
import type { Status } from "./config-session.ts";
import { isList, ListPicker } from "./ListPicker.tsx";
import { Screen, useBodyRows } from "./Screen.tsx";
import { TextInput } from "./TextInput.tsx";

type Props = {
  setup: Setup;
  dryRun: boolean;
  colorDepth: number;
  loadSkill: (request: SkillRequest) => OutsideSkill | { problem: string };
  onDone: (answers: Answers) => void;
  onBack: () => void;
};

type Field = { key: AnswerKey; label: string; help: string };
type TextKey = "name" | "description" | "protected" | "context";

const FIELDS: readonly Field[] = [
  {
    key: "name",
    label: "Project name",
    help: "Used in the generated files, and for the GitHub repo.",
  },
  { key: "description", label: "Description", help: "One sentence about the project. Optional." },
  {
    key: "protected",
    label: "Protected branches",
    help: "Branches you can't commit or push to, separated by commas.",
  },
  {
    key: "docsChecks",
    label: "Docs checks",
    help: "Keep the docs easy for an agent to read. Press enter to choose which checks to run.",
  },
  {
    key: "architectureChecks",
    label: "Architecture rules",
    help: "Enforce docs/architecture-rules: what must not import what, and what must not exist.",
  },
  {
    key: "regressionTests",
    label: "Regression tests",
    help: "Check in CI that the tests catch the bugs you list in regressions/. Needs Vitest.",
  },
  {
    key: "pushChecks",
    label: "Push checks",
    help: "Run the CI commands, and the checks only CI would run, before each push.",
  },
  {
    key: "ci",
    label: "CI workflow",
    help: "Write a GitHub Actions workflow that runs your commands and the checks on every pull request.",
  },
  {
    key: "ciCommands",
    label: "CI commands",
    help: "What CI and the push checks run. Press enter to choose, or to add your own.",
  },
  {
    key: "releases",
    label: "Releases",
    help: "Write a workflow you run by hand, which makes a versioned GitHub Release from the commits.",
  },
  {
    key: "githubFiles",
    label: "GitHub files",
    help: "Issue and PR templates, and workflows that check and label PRs. Press enter to choose.",
  },
  {
    key: "skills",
    label: "Agent skills",
    help: "Procedures for agents to follow: PRs, tests and docs. Press enter to choose, or to add your own.",
  },
  {
    key: "github",
    label: "GitHub repo",
    help: "Create a private GitHub repo of the same name as origin.",
  },
  {
    key: "commit",
    label: "Commit the setup",
    help: "Commit the files init writes and the agent changes. If not, the report prints the commands.",
  },
  {
    key: "fill",
    label: "Agent for the docs",
    help: "Opens this agent to fill the docs from the code with you. Setup finishes when you quit it.",
  },
  {
    key: "context",
    label: "Agent context",
    help: "Anything else that agent should know. Goes only into its prompt. Optional.",
  },
];
const TAG_COLORS: Record<PlanLine["tag"], string> = {
  create: "green",
  update: "yellow",
  skip: "gray",
  git: "blue",
  github: "blue",
  agent: "cyan",
  note: "magenta",
  stop: "red",
};
const TAG_WIDTH = 8;

export function SetupScreen({ setup, dryRun, colorDepth, loadSkill, onDone, onBack }: Props) {
  const { state, config, sources, agents } = setup;
  const [answers, setAnswers] = useState(setup.answers);
  const [selected, setSelected] = useState(0);
  const [mode, setMode] = useState<"form" | "text" | "pick" | "review">("form");
  const [status, setStatus] = useState<Status>();
  const [touched, setTouched] = useState<ReadonlySet<AnswerKey>>(new Set());
  const [leaving, setLeaving] = useState(false);
  const { flags, body } = useBodyRows(20);
  const { columns } = useWindowSize();

  const agentChoices = [
    undefined,
    ...new Set([...agents, ...(setup.answers.fill ? [setup.answers.fill] : [])]),
  ];
  const fields = FIELDS.filter(
    ({ key }) =>
      (key !== "ci" || !state.ciWorkflow) &&
      (key !== "ciCommands" || answers.pushChecks || (answers.ci && !state.ciWorkflow)) &&
      (key !== "releases" || !state.existing.has(RELEASE_WORKFLOW_PATH)) &&
      (key !== "github" || !state.hasOrigin) &&
      (key !== "commit" || state.hasCommits) &&
      (key !== "fill" || agentChoices.length > 1) &&
      (key !== "context" || answers.fill),
  );
  const field = fields[selected];
  const commitIfChosen = {
    message: setup.answers.commit?.message ?? INIT_COMMIT_MESSAGE,
    newBranch: true,
  };
  const commitTarget = setupCommitTarget(state, {
    ...answers,
    commit: answers.commit ?? commitIfChosen,
  });
  const planned = plan(state, answers, { interactive: true, config, templates: setup.templates });
  const problem = planProblem(planned);
  const lines: PlanLine[] = [
    ...(problem ? [{ tag: "stop" as const, text: problem }] : []),
    ...planLines(planned),
  ];

  const change = (key: AnswerKey, update: () => void) => {
    update();
    setTouched((old) => new Set([...old, key]));
    setStatus(undefined);
  };
  const toggle = (key: AnswerKey, back: boolean) => {
    if (
      key === "architectureChecks" ||
      key === "regressionTests" ||
      key === "pushChecks" ||
      key === "ci" ||
      key === "releases" ||
      key === "github"
    )
      return change(key, () => setAnswers((a) => ({ ...a, [key]: !a[key] })));
    if (key === "commit")
      return change(key, () =>
        setAnswers((a) => ({ ...a, commit: a.commit ? undefined : commitIfChosen })),
      );
    const step = back ? agentChoices.length - 1 : 1;
    change(key, () =>
      setAnswers((a) => ({
        ...a,
        fill: agentChoices[(agentChoices.indexOf(a.fill) + step) % agentChoices.length],
      })),
    );
  };
  const submitText = (key: TextKey, text: string) => {
    if (key === "protected") {
      const parsed = parseBranches(text);
      if ("error" in parsed) return setStatus({ text: parsed.error, bad: true });
      change(key, () => setAnswers((a) => ({ ...a, protected: parsed.branches })));
    } else {
      if (key === "name" && !text.trim()) return setStatus({ text: "Enter a name.", bad: true });
      change(key, () => setAnswers((a) => ({ ...a, [key]: text.trim() })));
    }
    setMode("form");
    setSelected((i) => i + 1);
  };

  useInput(
    (input, key) => {
      const leave = key.escape || input === "q";
      setLeaving(leave && touched.size > 0);
      if (leave)
        return !touched.size || leaving
          ? onBack()
          : setStatus({
              text: "Press esc again to leave. Your answers here will be lost.",
              bad: true,
            });
      if (leaving) setStatus(undefined);
      if (key.upArrow || input === "k" || (key.tab && key.shift))
        return setSelected((i) => (i + fields.length) % (fields.length + 1));
      if (key.downArrow || input === "j" || key.tab)
        return setSelected((i) => (i + 1) % (fields.length + 1));
      const confirm = key.return || input === " ";
      if (!field) {
        if (confirm) setMode("review");
        return;
      }
      if (isText(field.key)) {
        if (!confirm) return;
        setStatus(undefined);
        setMode("text");
      } else if (isList(field.key)) {
        if (!confirm) return;
        setStatus(undefined);
        setMode("pick");
      } else if (confirm || key.leftArrow || key.rightArrow) toggle(field.key, key.leftArrow);
    },
    { isActive: mode === "form" },
  );

  if (mode === "review") {
    return (
      <Review
        lines={lines}
        counts={planCounts(planned)}
        blocked={problem !== undefined}
        dryRun={dryRun}
        colorDepth={colorDepth}
        onDone={() => onDone(answers)}
        onBack={() => setMode("form")}
      />
    );
  }

  if (mode === "pick" && field && isList(field.key)) {
    const { outsideSkills = [] } = answers;
    const addSkill = (request: SkillRequest) => {
      const skill = loadSkill(request);
      if ("problem" in skill) return skill;
      if ([...SKILLS, ...outsideSkills.map(({ name }) => name)].includes(skill.name))
        return { problem: `${skill.name} is already in the list.` };
      setAnswers((a) => ({ ...a, outsideSkills: [...outsideSkills, skill] }));
      return skill;
    };
    const isAnswered = touched.has("githubFiles") || sources.githubFiles !== undefined;
    const offered = isCiOff(state, answers)
      ? GITHUB_FILES.filter((file) => !addsWorkflow(file))
      : [...GITHUB_FILES];
    return (
      <ListPicker
        list={field.key}
        initial={isAnswered ? answers : { ...answers, githubFiles: offered }}
        suggestedCommands={state.ci.suggested}
        outsideSkills={outsideSkills.map((skill) => ({
          name: skill.name,
          help: "problem" in skill ? `can't be read: ${skill.problem}` : `from ${skill.source}`,
        }))}
        colorDepth={colorDepth}
        onAddSkill={addSkill}
        onDone={(key, picked) => {
          change(key, () => setAnswers((a) => ({ ...a, [key]: picked })));
          setMode("form");
          setSelected((i) => i + 1);
        }}
        onCancel={() => setMode("form")}
      />
    );
  }

  // The file list is on the review page. What reaches beyond files is worth seeing while answering, furthest first.
  const effects = rowsOf(
    ["stop", "github", "agent", "note", "git"].flatMap((tag) =>
      lines.filter((line) => line.tag === tag),
    ),
    columns - 4,
  );
  const helpMargin = body - fields.length < 5 ? 0 : 1;
  const room = Math.max(1, body - fields.length - 1 - helpMargin);
  const shown = effects.length > room ? effects.slice(0, room - 1) : effects;
  return (
    <Screen
      title={`Set up this project${dryRun ? "  (dry run)" : ""}`}
      keys={
        mode === "text"
          ? "enter done · esc cancel"
          : `↑↓ move · enter ${!field ? "review" : isText(field.key) ? "edit" : isList(field.key) ? "choose" : "change"} · esc back`
      }
      colorDepth={colorDepth}
      flags={flags}
    >
      {fields.map(({ key, label }, i) => (
        <FieldRow
          key={key}
          label={label}
          selected={i === selected}
          note={touched.has(key) ? undefined : sources[key]}
        >
          {mode === "text" && i === selected && isText(key) ? (
            <TextInput
              initial={textOf(key, answers)}
              onSubmit={(text) => submitText(key, text)}
              onCancel={() => (setStatus(undefined), setMode("form"))}
            />
          ) : isText(key) ? (
            <Text wrap="truncate" dimColor={!textOf(key, answers)}>
              {textOf(key, answers) || "none"}
            </Text>
          ) : isList(key) ? (
            <Text wrap="truncate" dimColor={!answers[key].length}>
              {answers[key].join(", ") || "none"}
            </Text>
          ) : key === "fill" ? (
            <Text>
              {agentChoices
                .map((agent) => `${agent === answers.fill ? "●" : "○"} ${agent ?? "none"}`)
                .join("   ")}
            </Text>
          ) : key === "commit" ? (
            <Text wrap="truncate">
              {answers.commit ? "● yes" : "○ yes"}
              {commitTarget &&
                `, on ${commitTarget.newBranchFrom === undefined ? "" : "the new branch "}${commitTarget.branch}`}
              {answers.commit ? "   ○ no" : "   ● no"}
            </Text>
          ) : (
            <Text>{answers[key] ? "● yes   ○ no" : "○ yes   ● no"}</Text>
          )}
        </FieldRow>
      ))}
      <Text color={field ? undefined : "cyan"} bold>
        {field ? "  " : "▸ "}Review and set up →
      </Text>
      <Box marginTop={helpMargin}>
        <Text color={status ? "red" : undefined} dimColor={!status} wrap="truncate">
          {status?.text ??
            field?.help ??
            (dryRun
              ? "See every file first. This is a dry run, so nothing will be written."
              : "See every file before anything is written.")}
        </Text>
      </Box>
      <Text wrap="truncate">
        <Text bold>What will happen </Text>
        <Text dimColor>{planCounts(planned)}</Text>
      </Text>
      <PlanRows rows={shown} />
      {shown.length < effects.length && (
        <Text dimColor>{`… ${effects.length - shown.length} more lines on the review page`}</Text>
      )}
    </Screen>
  );
}

type ReviewProps = {
  lines: PlanLine[];
  counts: string;
  blocked: boolean;
  dryRun: boolean;
  colorDepth: number;
  onDone: () => void;
  onBack: () => void;
};

function Review({ lines, counts, blocked, dryRun, colorDepth, onDone, onBack }: ReviewProps) {
  const { flags, body } = useBodyRows(20);
  const { columns } = useWindowSize();
  const [top, setTop] = useState(0);
  const isFirst = ({ tag }: PlanLine) => tag === "stop" || tag === "note";
  const rows = rowsOf(
    [...lines.filter(isFirst), ...lines.filter((line) => !isFirst(line))],
    columns - 4,
  );
  const size = Math.max(1, body - 4);
  const last = Math.max(0, rows.length - size);
  const from = Math.min(top, last);
  useInput((input, key) => {
    if (key.upArrow || input === "k") setTop(Math.max(0, from - 1));
    else if (key.downArrow || input === "j") setTop(Math.min(last, from + 1));
    else if (key.pageUp) setTop(Math.max(0, from - size));
    else if (key.pageDown || input === " ") setTop(Math.min(last, from + size));
    else if (key.return || /^y$/i.test(input)) return blocked ? undefined : onDone();
    else if (key.escape || input === "q" || /^n$/i.test(input)) onBack();
  });
  return (
    <Screen
      title={`Review${dryRun ? "  (dry run)" : ""}`}
      keys={`${last ? "↑↓ scroll · " : ""}${blocked ? "" : `enter ${dryRun ? "finish the dry run" : "set up"} · `}esc change answers`}
      colorDepth={colorDepth}
      flags={flags}
    >
      <Text dimColor>
        {counts}
        {last ? ` · lines ${from + 1}-${from + size} of ${rows.length}` : ""}
      </Text>
      <Box flexDirection="column" marginY={1}>
        <PlanRows rows={rows.slice(from, from + size)} />
      </Box>
      <Text color={blocked ? "red" : "yellow"}>
        {blocked
          ? "Stopped: nothing will be written until the problem above is fixed."
          : dryRun
            ? "Dry run: enter prints this plan and writes nothing."
            : "Press enter to do all of this."}
      </Text>
    </Screen>
  );
}

const isText = (key: AnswerKey): key is TextKey =>
  key === "name" || key === "description" || key === "protected" || key === "context";
const textOf = (key: TextKey, answers: Answers) =>
  key === "protected" ? answers[key].join(", ") : (answers[key] ?? "");

function FieldRow({
  label,
  selected,
  note,
  children,
}: {
  label: string;
  selected: boolean;
  note: string | undefined;
  children: ReactNode;
}) {
  return (
    <Box>
      <Box width={22} flexShrink={0}>
        <Text color={selected ? "cyan" : undefined}>
          {selected ? "▸ " : "  "}
          {label}
        </Text>
      </Box>
      <Box flexShrink={1}>{children}</Box>
      {note && (
        <Box flexShrink={0} marginLeft={3}>
          <Text dimColor>{`from ${note}`}</Text>
        </Box>
      )}
    </Box>
  );
}

type PlanRow = Pick<PlanLine, "tag" | "text"> & { first: boolean; owner: string };

/** Splits plan lines into single terminal rows, so the page knows how many fit. */
function rowsOf(lines: PlanLine[], width: number): PlanRow[] {
  return lines.flatMap(({ tag, owner, text }) => {
    const label = owner ? ownerColumn(owner) : "";
    const rows = text
      .split("\n")
      .flatMap((line) => wrap(line, Math.max(20, width - TAG_WIDTH - label.length)));
    return rows.map((row, i) => ({
      tag,
      first: i === 0,
      owner: i ? " ".repeat(label.length) : label,
      text: row,
    }));
  });
}

function PlanRows({ rows }: { rows: PlanRow[] }) {
  return rows.map(({ tag, first, owner, text }, i) => (
    <Text key={i} wrap="truncate">
      <Text color={TAG_COLORS[tag]}>{(first ? tag : "").padEnd(TAG_WIDTH)}</Text>
      <Text dimColor>{owner}</Text>
      {text}
    </Text>
  ));
}
