import { Box, Text, useInput } from "ink";
import { useState } from "react";
import type { SkillRequest } from "../domain/planning/skills.ts";
import { withoutLogins } from "../domain/references/same-source.ts";
import { Screen, useBodyRows } from "./Screen.tsx";
import { TextInput } from "./TextInput.tsx";

const FIELDS = [
  { key: "source", label: "Folder or git URL", empty: "required" },
  { key: "ref", label: "Tag, branch or SHA", empty: "optional, for git" },
  { key: "dir", label: "Folder in the repo", empty: "optional, for git" },
] as const;

type Props = {
  colorDepth: number;
  /** Returns why the skill can't be added, if it can't. */
  onSubmit: (request: SkillRequest) => string | undefined;
  onCancel: () => void;
};

export function SkillForm({ colorDepth, onSubmit, onCancel }: Props) {
  const [draft, setDraft] = useState<SkillRequest>({ source: "", ref: "", dir: "" });
  const [selected, setSelected] = useState(0);
  const [problem, setProblem] = useState("");
  const [busy, setBusy] = useState(false);
  const { flags } = useBodyRows(10);

  const submit = (request: SkillRequest) => {
    setDraft(request);
    setProblem("");
    setBusy(true);
    setTimeout(() => {
      const found = onSubmit(request);
      if (found === undefined) return;
      setBusy(false);
      setProblem(found);
    }, 50);
  };
  useInput(
    (_, key) => {
      if (key.upArrow || (key.tab && key.shift))
        setSelected((i) => (i + FIELDS.length - 1) % FIELDS.length);
      else if (key.downArrow || key.tab) setSelected((i) => (i + 1) % FIELDS.length);
    },
    { isActive: !busy },
  );

  return (
    <Screen
      title="Add a skill"
      keys="↑↓ field · enter done · esc cancel"
      colorDepth={colorDepth}
      flags={flags}
    >
      {FIELDS.map(({ key, label, empty }, i) => (
        <Box key={key}>
          <Box width={23} flexShrink={0}>
            <Text color={i === selected ? "cyan" : undefined}>
              {i === selected ? "▸ " : "  "}
              {label}
            </Text>
          </Box>
          {i === selected && !busy ? (
            <TextInput
              key={key}
              initial={draft[key]}
              onChange={(value) => setDraft((old) => ({ ...old, [key]: value }))}
              onSubmit={(value) => submit({ ...draft, [key]: value })}
              onCancel={onCancel}
            />
          ) : (
            <Text wrap="truncate" dimColor={!draft[key]}>
              {withoutLogins(draft[key]) || empty}
            </Text>
          )}
        </Box>
      ))}
      <Box marginTop={1}>
        <Text color={problem ? "red" : undefined} dimColor={!problem}>
          {problem ||
            (busy
              ? "Reading the skill…"
              : "The folder has to hold a SKILL.md. An agent will follow it, so only add one you trust.")}
        </Text>
      </Box>
    </Screen>
  );
}
