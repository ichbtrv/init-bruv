import { Box, Text, useInput } from "ink";
import { type ReactNode, useState } from "react";
import {
  effective,
  formatValue,
  nextChoice,
  type OptionKey,
  OPTIONS,
  parseOption,
  referenceLabel,
  type Scope,
  setOption,
} from "../domain/config/config-edit.ts";
import { type ConfigLayer, formatConfigError, mergeConfigs } from "../domain/config/config.ts";
import {
  namedSkills,
  parseSkillRequest,
  skillName,
  type SkillRequest,
  SKILLS,
  type SkillSource,
  skillSources,
  sourceLabel,
} from "../domain/planning/skills.ts";
import { CiCommandsPicker } from "./CiCommandsPicker.tsx";
import { type ConfigSession, SCOPE_LABELS, SCOPES, type Status } from "./config-session.ts";
import { DocsChecksPicker } from "./DocsChecksPicker.tsx";
import { GithubFilesPicker } from "./GithubFilesPicker.tsx";
import { SavePrompt } from "./SavePrompt.tsx";
import { Screen, useBodyRows, visible } from "./Screen.tsx";
import { SkillsPicker } from "./SkillsPicker.tsx";
import { TextInput } from "./TextInput.tsx";

export type ConfigView = { scope: Scope; row: number };
type Props = {
  session: ConfigSession;
  /** Where to open, so coming back from the references lands on the same row. */
  view: ConfigView;
  colorDepth: number;
  onView: (view: ConfigView) => void;
  onReferences: (name: string | undefined) => void;
  onBack: () => void;
};
type ListKey = "docsChecks" | "ciCommands" | "githubFiles" | "skills";
type Mode =
  | { kind: "list" }
  | { kind: "text"; key: OptionKey }
  | { kind: "pick"; key: ListKey }
  | { kind: "leave" };

const COLUMNS = { label: 22, own: "38%" };

export function ConfigScreen({ session, view, colorDepth, onView, onReferences, onBack }: Props) {
  const { sources, draft, changed, dryRun } = session;
  const [mode, setMode] = useState<Mode>({ kind: "list" });
  const [status, setStatus] = useState<Status>();
  const [newSkills, setNewSkills] = useState<SkillSource[]>([]);
  const { flags, body } = useBodyRows(20);

  const { scope } = view;
  const source = sources[scope];
  const layer = draft[scope];
  const references = layer.references ?? [];
  const merged = mergeConfigs([draft.user, draft.project]).references;
  const rowCount = OPTIONS.length + references.length + 1;
  const row = Math.min(view.row, rowCount - 1);
  const option = OPTIONS[row];

  const update = (next: ConfigLayer) => {
    session.update({ [scope]: next });
    setStatus(undefined);
  };

  useInput(
    (input, key) => {
      if (key.upArrow || input === "k")
        return onView({ scope, row: (row + rowCount - 1) % rowCount });
      if (key.downArrow || input === "j") return onView({ scope, row: (row + 1) % rowCount });
      if (key.tab) return onView({ scope: scope === "user" ? "project" : "user", row });
      if (key.escape || input === "q")
        return changed.length && !dryRun ? setMode({ kind: "leave" }) : onBack();
      if (input === "s") return setStatus(session.save());
      const change = key.return || input === " ";
      if (!option) return change ? onReferences(references[row - OPTIONS.length]?.name) : undefined;
      if (!change && input !== "x") return;
      if (source.errors.length)
        return setStatus({ text: "This file has errors. Fix them by hand first.", bad: true });
      if (input === "x") update(setOption(layer, option.key, undefined));
      else if (option.choices)
        update(setOption(layer, option.key, nextChoice(option.choices, layer[option.key])));
      else if (option.key === "skills") {
        setNewSkills([]);
        setMode({ kind: "pick", key: option.key });
      } else if (
        option.key === "docsChecks" ||
        option.key === "ciCommands" ||
        option.key === "githubFiles"
      )
        setMode({ kind: "pick", key: option.key });
      else setMode({ kind: "text", key: option.key });
    },
    { isActive: mode.kind === "list" },
  );

  if (mode.kind === "pick") {
    const { key } = mode;
    const props = {
      colorDepth,
      onCancel: () => setMode({ kind: "list" }),
      onDone: (picked: ConfigLayer[ListKey]) => {
        update(setOption(layer, key, picked));
        setMode({ kind: "list" });
      },
    };
    if (key === "docsChecks")
      return <DocsChecksPicker initial={layer.docsChecks ?? []} {...props} />;
    if (key === "ciCommands")
      return <CiCommandsPicker suggested={[]} initial={layer.ciCommands ?? []} {...props} />;
    if (key === "skills") {
      const known = [...skillSources(layer.skills), ...newSkills];
      const addSkill = (request: SkillRequest) => {
        const parsed = parseSkillRequest(request);
        if ("problem" in parsed) return parsed;
        const { skill } = parsed;
        if ([...SKILLS, ...known.map(skillName)].includes(skill.name))
          return { problem: `${skill.name} is already in the list.` };
        setNewSkills([...newSkills, skill]);
        return skill;
      };
      const outside = known.map((skill) => ({
        name: skill.name,
        help: `from ${sourceLabel(skill)}`,
      }));
      return (
        <SkillsPicker
          {...props}
          outside={outside}
          initial={(layer.skills ?? []).map(skillName)}
          onAdd={addSkill}
          onDone={(names) => props.onDone(namedSkills(names, known))}
        />
      );
    }
    return <GithubFilesPicker initial={layer.githubFiles ?? []} {...props} />;
  }

  const rows = [
    ...OPTIONS.map((o, i) => {
      const inEffect = effective(o.key, draft);
      const editing = mode.kind === "text" && mode.key === o.key;
      return (
        <Row
          key={o.key}
          selected={i === row}
          label={o.label}
          own={
            editing ? (
              <TextInput
                initial={layer[o.key] === undefined ? "" : formatValue(layer[o.key])}
                onCancel={() => setMode({ kind: "list" })}
                onSubmit={(text) => {
                  const result = parseOption(o.key, text);
                  if ("error" in result) return setStatus({ text: result.error, bad: true });
                  update(setOption(layer, o.key, result.value));
                  setMode({ kind: "list" });
                }}
              />
            ) : (
              <Text wrap="truncate" dimColor={layer[o.key] === undefined}>
                {formatValue(layer[o.key])}
              </Text>
            )
          }
          result={inEffect ? `${formatValue(inEffect.value)}  (${inEffect.from})` : o.unset}
        />
      );
    }),
    ...references.map((ref, i) => (
      <Row
        key={`ref-${ref.name}`}
        selected={OPTIONS.length + i === row}
        label={`ref: ${ref.name}`}
        own={<Text wrap="truncate">{referenceLabel(ref)}</Text>}
        result={
          scope === "user" && draft.project.references?.some((r) => r.name === ref.name)
            ? "replaced by project"
            : (ref.about ?? "")
        }
      />
    )),
    <Row
      key="references"
      selected={row === rowCount - 1}
      label="Manage references →"
      own={<Text> </Text>}
      result={merged.length ? `${merged.length} in effect` : "none yet"}
    />,
  ];
  // The tabs, file, header, help and status lines around the list.
  const list = visible(rows, row, Math.max(1, body - 8));

  const problem = source.errors[0];
  return (
    <Screen
      title={`Config${changed.length ? "  ● unsaved changes" : ""}${dryRun ? "  (dry run)" : ""}`}
      keys={
        mode.kind === "text"
          ? "enter done · esc cancel · empty clears it"
          : `↑↓ move · enter ${option ? "change · x clear" : "open"} · tab switch file · s save · esc back`
      }
      colorDepth={colorDepth}
      flags={flags}
    >
      <Text>
        {SCOPES.map((s) => (
          <Text key={s} color={s === scope ? "cyan" : undefined} dimColor={s !== scope}>
            {s === scope ? "● " : "○ "}
            {SCOPE_LABELS[s]}
            {changed.includes(s) ? "*" : ""}
            {"   "}
          </Text>
        ))}
      </Text>
      <Text dimColor wrap="truncate-start">
        {source.file}
        {source.text === undefined ? " (created when you save)" : ""}
      </Text>
      <Box marginTop={1}>
        <Box width={COLUMNS.label} flexShrink={0}>
          <Text
            dimColor
          >{`  Option${list.items.length < rows.length ? ` ${list.start + 1}–${list.start + list.items.length} of ${rows.length}` : ""}`}</Text>
        </Box>
        <Box width={COLUMNS.own}>
          <Text dimColor>In this file</Text>
        </Box>
        <Box flexGrow={1} flexShrink={1} flexBasis={0}>
          <Text dimColor>What init uses</Text>
        </Box>
      </Box>
      {list.items}
      <Box marginTop={1} flexDirection="column">
        <Text dimColor>
          {option?.help ??
            "Repos and folders for agents to read. Add, edit, remove and sync them on their own page."}
        </Text>
        {mode.kind === "leave" ? (
          <SavePrompt
            question="Save your changes?"
            onSave={() => {
              const result = session.save();
              if (!result.bad) return onBack();
              setStatus(result);
              setMode({ kind: "list" });
            }}
            onDiscard={onBack}
            onCancel={() => setMode({ kind: "list" })}
          />
        ) : (
          <Text color={status && !status.bad ? "green" : "red"} wrap="truncate">
            {status?.text ?? (problem ? formatConfigError(problem) : " ")}
          </Text>
        )}
      </Box>
    </Screen>
  );
}

function Row({
  selected,
  label,
  own,
  result,
}: {
  selected: boolean;
  label: string;
  own: ReactNode;
  result: string;
}) {
  return (
    <Box>
      <Box width={COLUMNS.label} flexShrink={0}>
        <Text wrap="truncate" color={selected ? "cyan" : undefined}>
          {selected ? "▸ " : "  "}
          {label}
        </Text>
      </Box>
      <Box width={COLUMNS.own} paddingRight={2}>
        {own}
      </Box>
      <Box flexGrow={1} flexShrink={1} flexBasis={0}>
        <Text wrap="truncate" dimColor>
          {result}
        </Text>
      </Box>
    </Box>
  );
}
