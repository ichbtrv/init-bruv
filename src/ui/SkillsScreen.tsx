import { Box, Text, useInput, useWindowSize } from "ink";
import { useState } from "react";
import type { SkillPreview, SkillRow } from "../application/skills/skills.ts";
import type { SkillRequest } from "../domain/planning/skills.ts";
import { wrap } from "../domain/planning/wrap.ts";
import type { Status } from "./config-session.ts";
import { Screen, useBodyRows, visible } from "./Screen.tsx";
import { SkillForm } from "./SkillForm.tsx";

export type SkillActions = {
  list: () => SkillRow[];
  preview: (request: SkillRequest) => SkillPreview | { problem: string };
  remove: (name: string) => { text: string } | { problem: string };
};
type Props = { actions: SkillActions; dryRun: boolean; colorDepth: number; onBack: () => void };
type Mode =
  | { kind: "list" | "busy" | "form" }
  | { kind: "add"; preview: SkillPreview }
  | { kind: "remove"; name: string };

export function SkillsScreen({ actions, dryRun, colorDepth, onBack }: Props) {
  const [skills, setSkills] = useState(actions.list);
  const [selected, setSelected] = useState(0);
  const [mode, setMode] = useState<Mode>({ kind: "list" });
  const [status, setStatus] = useState<Status>();
  const { flags, body } = useBodyRows(14);

  const rowCount = skills.length + 1;
  const row = Math.min(selected, rowCount - 1);
  const skill = skills[row];

  const finish = (action: () => { text: string } | { problem: string }) => {
    try {
      const result = action();
      setStatus("problem" in result ? { text: result.problem, bad: true } : result);
    } catch (error) {
      setStatus({ text: error instanceof Error ? error.message : String(error), bad: true });
    }
    setSkills(actions.list());
    setMode({ kind: "list" });
  };
  const open = (request: SkillRequest) => {
    const preview = actions.preview(request);
    if ("problem" in preview) return preview.problem;
    setMode({ kind: "add", preview });
    return undefined;
  };

  useInput(
    (input, key) => {
      if (key.upArrow || input === "k") return setSelected((row + rowCount - 1) % rowCount);
      if (key.downArrow || input === "j") return setSelected((row + 1) % rowCount);
      if (key.escape || input === "q") return onBack();
      if (input === "x" && skill?.inProject) return setMode({ kind: "remove", name: skill.name });
      if (!key.return && input !== " ") return;
      setStatus(undefined);
      if (!skill) return setMode({ kind: "form" });
      if (skill.inProject)
        return setStatus({
          text: `${skill.name} is already in the project. Press x to remove it.`,
        });
      setMode({ kind: "busy" });
      setTimeout(() => {
        const problem = open({ source: skill.name, ref: "", dir: "" });
        if (problem === undefined) return;
        setStatus({ text: problem, bad: true });
        setMode({ kind: "list" });
      }, 50);
    },
    { isActive: mode.kind === "list" },
  );
  useInput(
    (input, key) => {
      if (mode.kind !== "remove") return;
      if (/^y$/i.test(input)) finish(() => actions.remove(mode.name));
      else if (key.escape || /^n$/i.test(input)) setMode({ kind: "list" });
    },
    { isActive: mode.kind === "remove" },
  );

  if (mode.kind === "form")
    return (
      <SkillForm
        colorDepth={colorDepth}
        onSubmit={open}
        onCancel={() => setMode({ kind: "list" })}
      />
    );
  if (mode.kind === "add")
    return (
      <AddPreview
        lines={mode.preview.lines}
        dryRun={dryRun}
        colorDepth={colorDepth}
        onDone={() => finish(() => ({ text: mode.preview.add() }))}
        onBack={() => setMode({ kind: "list" })}
      />
    );

  const rows = [
    ...skills.map(({ name, source, inProject }, i) => (
      <Text key={name} wrap="truncate">
        <Text
          color={i === row ? "cyan" : undefined}
        >{`${i === row ? "▸" : " "} ${inProject ? "●" : "○"} ${name.padEnd(24)}`}</Text>
        <Text color={inProject ? "green" : undefined} dimColor={!inProject}>
          {(inProject ? "in the project" : "not added").padEnd(17)}
        </Text>
        <Text dimColor>{source}</Text>
      </Text>
    )),
    <Text key="add row" color={skill ? undefined : "cyan"}>
      {skill ? "  " : "▸ "}+ Add a skill from a folder or git repo
    </Text>,
  ];
  return (
    <Screen
      title={`Skills${dryRun ? "  (dry run)" : ""}`}
      keys={`↑↓ move · ${!skill ? "enter choose" : skill.inProject ? "x remove" : "enter add"} · esc back`}
      colorDepth={colorDepth}
      flags={flags}
    >
      <Text dimColor>
        Procedures for agents, copied into .agents/skills/ and committed with the project.
      </Text>
      <Box flexDirection="column" marginTop={1}>
        {visible(rows, row, Math.max(1, body - 7)).items}
      </Box>
      <Box marginTop={1}>
        {mode.kind === "remove" ? (
          <Text color="yellow">Remove {mode.name} from this project? y yes · n no</Text>
        ) : (
          <Text color={status ? (status.bad ? "red" : "green") : undefined}>
            {mode.kind === "busy" ? "Reading the skill…" : (status?.text ?? " ")}
          </Text>
        )}
      </Box>
    </Screen>
  );
}

function AddPreview({
  lines,
  dryRun,
  colorDepth,
  onDone,
  onBack,
}: {
  lines: string[];
  dryRun: boolean;
  colorDepth: number;
  onDone: () => void;
  onBack: () => void;
}) {
  const { flags, body } = useBodyRows(14);
  const { columns } = useWindowSize();
  const [top, setTop] = useState(0);
  const rows = lines.flatMap((line) => wrap(line, columns - 4));
  const size = Math.max(1, body - 3);
  const last = Math.max(0, rows.length - size);
  useInput((input, key) => {
    if (key.upArrow || input === "k") setTop((n) => Math.max(0, n - 1));
    else if (key.downArrow || input === "j") setTop((n) => Math.min(last, n + 1));
    else if (key.return || /^y$/i.test(input)) onDone();
    else if (key.escape || input === "q" || /^n$/i.test(input)) onBack();
  });
  return (
    <Screen
      title={`Add this skill?${dryRun ? "  (dry run)" : ""}`}
      keys={`${last ? "↑↓ scroll · " : ""}enter ${dryRun ? "finish the dry run" : "add"} · esc cancel`}
      colorDepth={colorDepth}
      flags={flags}
    >
      {rows.slice(top, top + size).map((text, i) => (
        <Text key={i} wrap="truncate">
          {text || " "}
        </Text>
      ))}
      <Box marginTop={1}>
        <Text color="yellow">
          {last ? `Lines ${top + 1}-${Math.min(top + size, rows.length)} of ${rows.length}. ` : ""}
          An agent will follow it, so only add one you trust.
        </Text>
      </Box>
    </Screen>
  );
}
