import { Box, Text, useInput } from "ink";
import { useMemo, useState } from "react";
import { referenceLabel, type Scope, setReferences } from "../domain/config/config-edit.ts";
import { type Config, mergeConfigs, type Reference } from "../domain/config/config.ts";
import { type ConfigSession, SCOPE_LABELS, SCOPES, type Status } from "./config-session.ts";
import { ReferenceForm } from "./ReferenceForm.tsx";
import { Report } from "./Report.tsx";
import { SavePrompt } from "./SavePrompt.tsx";
import { Screen, useBodyRows, visible } from "./Screen.tsx";

type Entry = { scope: Scope; reference: Reference };
type Props = {
  session: ConfigSession;
  /** The reference to start on, when opened from its row in the config. */
  focus: { scope: Scope; name: string | undefined };
  /** Opened from the config, unsaved edits go back with you instead of being settled here. */
  fromConfig: boolean;
  colorDepth: number;
  readStatus: (config: Config) => Record<string, string>;
  runSync: () => string;
  onBack: () => void;
};
type Mode =
  | { kind: "list" }
  | { kind: "form"; entry: Entry | undefined }
  | { kind: "leave" }
  | { kind: "save-to-sync" }
  | { kind: "sync" };

const ACTIONS = ["+ Add a reference", "Sync now"];

export function ReferencesScreen({
  session,
  focus,
  fromConfig,
  colorDepth,
  readStatus,
  runSync,
  onBack,
}: Props) {
  const { sources, draft, changed, dryRun } = session;
  const entries = SCOPES.flatMap((scope) =>
    (draft[scope].references ?? []).map((reference): Entry => ({ scope, reference })),
  );
  const [selected, setSelected] = useState(() => {
    const at = entries.findIndex(
      ({ scope, reference }) => scope === focus.scope && reference.name === focus.name,
    );
    return at >= 0 ? at : focus.name === undefined && entries.length ? 0 : entries.length;
  });
  const [mode, setMode] = useState<Mode>({ kind: "list" });
  const [status, setStatus] = useState<Status>();
  const [syncs, setSyncs] = useState(0);
  const { flags, body } = useBodyRows(14);

  const merged = mergeConfigs([draft.user, draft.project]);
  const referencesKey = JSON.stringify(merged.references);
  // oxlint-disable-next-line react-hooks/exhaustive-deps -- each status runs git, so read it again only when the references or the copies change
  const statuses = useMemo(() => readStatus(merged), [referencesKey, syncs]);

  const rowCount = entries.length + ACTIONS.length;
  const row = Math.min(selected, rowCount - 1);
  const entry = entries[row];
  const list = () => setMode({ kind: "list" });

  const blocked = (scope: Scope) =>
    sources[scope].errors.length
      ? `${sources[scope].file} has errors. Fix them by hand first.`
      : undefined;
  const sync = () =>
    changed.length && !dryRun ? setMode({ kind: "save-to-sync" }) : setMode({ kind: "sync" });
  const saveThen = (next: () => void) => {
    const result = session.save();
    if (!result.bad) return next();
    setStatus(result);
    list();
  };

  useInput(
    (input, key) => {
      if (key.upArrow || input === "k") return setSelected((row + rowCount - 1) % rowCount);
      if (key.downArrow || input === "j") return setSelected((row + 1) % rowCount);
      if (key.escape || input === "q")
        return changed.length && !dryRun && !fromConfig ? setMode({ kind: "leave" }) : onBack();
      if (input === "s") return setStatus(session.save());
      if (input === "y") return sync();
      if (input === "a") return setMode({ kind: "form", entry: undefined });
      if (input === "x" && entry) {
        const problem = blocked(entry.scope);
        if (problem) return setStatus({ text: problem, bad: true });
        session.update({
          [entry.scope]: setReferences(draft[entry.scope], (refs) =>
            refs.filter((r) => r !== entry.reference),
          ),
        });
        setStatus({ text: `Removed ${entry.reference.name}. Save to keep it that way.` });
      }
      if (!key.return && input !== " ") return;
      if (entry) return setMode({ kind: "form", entry });
      if (row === entries.length) return setMode({ kind: "form", entry: undefined });
      sync();
    },
    { isActive: mode.kind === "list" },
  );

  if (mode.kind === "sync") {
    const done = () => {
      setSyncs((n) => n + 1);
      list();
    };
    return (
      <Report
        title={`Sync references${dryRun ? "  (dry run)" : ""}`}
        busy="Syncing…"
        colorDepth={colorDepth}
        load={runSync}
        onBack={done}
      />
    );
  }
  if (mode.kind === "form") {
    const old = mode.entry;
    return (
      <ReferenceForm
        reference={old?.reference}
        scope={old?.scope ?? focus.scope}
        colorDepth={colorDepth}
        check={(scope, name) => {
          const taken = entries.some(
            (e) => e.reference !== old?.reference && e.scope === scope && e.reference.name === name,
          );
          return (
            blocked(scope) ??
            (old && blocked(old.scope)) ??
            (taken ? `${SCOPE_LABELS[scope]} already has a reference named ${name}` : undefined)
          );
        }}
        onCancel={list}
        onDone={(scope, next) => {
          if (old?.scope === scope) {
            session.update({
              [scope]: setReferences(draft[scope], (refs) =>
                refs.map((r) => (r === old.reference ? next : r)),
              ),
            });
          } else {
            session.update({
              ...(old && {
                [old.scope]: setReferences(draft[old.scope], (refs) =>
                  refs.filter((r) => r !== old.reference),
                ),
              }),
              [scope]: setReferences(draft[scope], (refs) => [...refs, next]),
            });
          }
          setStatus(undefined);
          list();
        }}
      />
    );
  }

  const describe = ({ scope, reference }: Entry) =>
    scope === "user" && draft.project.references?.some((r) => r.name === reference.name)
      ? "replaced by project"
      : (statuses[reference.name] ?? "");
  const rows = [
    ...entries.map(({ scope, reference }, i) => (
      <Box key={`${scope}-${reference.name}`}>
        <Box width="26%">
          <Text wrap="truncate" color={i === row ? "cyan" : undefined}>
            {i === row ? "▸ " : "  "}
            {reference.name}
          </Text>
        </Box>
        <Box width={15} flexShrink={0}>
          <Text dimColor>{SCOPE_LABELS[scope]}</Text>
        </Box>
        <Box flexGrow={1} flexShrink={1} flexBasis={0} paddingRight={2}>
          <Text wrap="truncate">{referenceLabel(reference)}</Text>
        </Box>
        <Box width={20} flexShrink={0}>
          <Text wrap="truncate" color={statuses[reference.name] === "synced" ? "green" : "yellow"}>
            {describe({ scope, reference })}
          </Text>
        </Box>
      </Box>
    )),
    ...ACTIONS.map((label, i) => (
      <Text key={label} color={entries.length + i === row ? "cyan" : undefined}>
        {entries.length + i === row ? "▸ " : "  "}
        {label}
      </Text>
    )),
  ];

  return (
    <Screen
      title={`References${changed.length ? "  ● unsaved changes" : ""}${dryRun ? "  (dry run)" : ""}`}
      keys={`↑↓ move · enter ${entry ? "edit · x remove" : "choose"} · a add · y sync · s save · esc ${fromConfig ? "back to config" : "back"}`}
      colorDepth={colorDepth}
      flags={flags}
    >
      <Text dimColor>Repos and folders for agents to read, copied into .references/.</Text>
      <Box flexDirection="column" marginTop={1}>
        {visible(rows, row, Math.max(1, body - 6)).items}
      </Box>
      <Box marginTop={1} flexDirection="column">
        <Text dimColor wrap="truncate">
          {entry?.reference.about ?? " "}
        </Text>
        {mode.kind === "leave" ? (
          <SavePrompt
            question="Save your changes?"
            onSave={() => saveThen(onBack)}
            onDiscard={onBack}
            onCancel={list}
          />
        ) : mode.kind === "save-to-sync" ? (
          <SavePrompt
            question="Syncing uses the saved config. Save and sync?"
            onSave={() => saveThen(() => setMode({ kind: "sync" }))}
            onCancel={list}
          />
        ) : (
          <Text color={status?.bad ? "red" : "green"} wrap="truncate">
            {status?.text ?? " "}
          </Text>
        )}
      </Box>
    </Screen>
  );
}
