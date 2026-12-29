import type { ComponentProps } from "react";
import type { Answers } from "../domain/planning/plan.ts";
import { CiCommandsPicker } from "./CiCommandsPicker.tsx";
import { DocsChecksPicker } from "./DocsChecksPicker.tsx";
import { GithubFilesPicker } from "./GithubFilesPicker.tsx";
import { SkillsPicker } from "./SkillsPicker.tsx";

export type ListKey = "docsChecks" | "ciCommands" | "githubFiles" | "skills";

type Props = {
  list: ListKey;
  initial: Pick<Answers, ListKey>;
  suggestedCommands: ComponentProps<typeof CiCommandsPicker>["suggested"];
  outsideSkills: ComponentProps<typeof SkillsPicker>["outside"];
  colorDepth: number;
  onAddSkill: ComponentProps<typeof SkillsPicker>["onAdd"];
  onDone: <K extends ListKey>(key: K, picked: Answers[K]) => void;
  onCancel: () => void;
};

export const isList = (key: string): key is ListKey =>
  key === "docsChecks" || key === "ciCommands" || key === "githubFiles" || key === "skills";

export function ListPicker({
  list,
  initial,
  suggestedCommands,
  outsideSkills,
  colorDepth,
  onAddSkill,
  onDone,
  onCancel,
}: Props) {
  const pick = <K extends ListKey>(key: K) => ({
    initial: initial[key],
    colorDepth,
    onDone: (picked: Answers[K]) => onDone(key, picked),
    onCancel,
  });
  switch (list) {
    case "docsChecks":
      return <DocsChecksPicker {...pick(list)} />;
    case "ciCommands":
      return <CiCommandsPicker suggested={suggestedCommands} {...pick(list)} />;
    case "githubFiles":
      return <GithubFilesPicker {...pick(list)} />;
    case "skills":
      return <SkillsPicker outside={outsideSkills} onAdd={onAddSkill} {...pick(list)} />;
  }
}
