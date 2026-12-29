import { useState } from "react";
import { type ShippedSkill, type SkillRequest, SKILLS } from "../domain/planning/skills.ts";
import { Picker } from "./Picker.tsx";
import { SkillForm } from "./SkillForm.tsx";

const HELP: Record<ShippedSkill, string> = {
  "pr-description": "write a PR description a reviewer can use",
  "pr-simplify": "shrink a branch's production code before it is merged",
  "pr-shepherd": "take a branch through review, CI and merge; only when you name it",
  "test-audit": "judge new tests, and prune weak ones",
  "technical-writing": "write and review docs against the source",
};
const ITEMS = SKILLS.map((value) => ({ value: value as string, help: HELP[value] }));

type Props = {
  outside: readonly { name: string; help: string }[];
  initial: readonly string[];
  colorDepth: number;
  /** Adds a skill to `outside`, or says why it can't. */
  onAdd: (request: SkillRequest) => { name: string } | { problem: string };
  onDone: (skills: string[]) => void;
  onCancel: () => void;
};

export function SkillsPicker({ outside, initial, colorDepth, onAdd, onDone, onCancel }: Props) {
  const [checked, setChecked] = useState(initial);
  const [adding, setAdding] = useState(false);
  if (adding) {
    const submit = (request: SkillRequest) => {
      const added = onAdd(request);
      if ("problem" in added) return added.problem;
      setChecked([...checked, added.name]);
      setAdding(false);
      return undefined;
    };
    return (
      <SkillForm colorDepth={colorDepth} onSubmit={submit} onCancel={() => setAdding(false)} />
    );
  }
  return (
    <Picker
      title="Agent skills"
      items={[...ITEMS, ...outside.map(({ name, help }) => ({ value: name, help }))]}
      initial={checked}
      note="Each one is yours to change once it is written. fill-docs always comes along."
      addLabel="Add a skill from a folder or git repo"
      onAdd={(picked) => {
        setChecked(picked);
        setAdding(true);
      }}
      colorDepth={colorDepth}
      onDone={onDone}
      onCancel={onCancel}
    />
  );
}
