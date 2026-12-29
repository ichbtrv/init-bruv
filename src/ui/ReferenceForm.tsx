import { Box, Text, useInput } from "ink";
import { useState } from "react";
import {
  draftOf,
  parseReference,
  type ReferenceDraft,
  type Scope,
} from "../domain/config/config-edit.ts";
import type { Reference } from "../domain/config/config.ts";
import { withoutLogins } from "../domain/references/same-source.ts";
import { SCOPE_LABELS } from "./config-session.ts";
import { Screen, useBodyRows } from "./Screen.tsx";
import { TextInput } from "./TextInput.tsx";

type Props = {
  reference: Reference | undefined;
  scope: Scope;
  colorDepth: number;
  /** Why this name can't be saved in that file, if it can't. */
  check: (scope: Scope, name: string) => string | undefined;
  onDone: (scope: Scope, reference: Reference) => void;
  onCancel: () => void;
};

const FIELDS = ["name", "kind", "source", "ref", "about", "scope"] as const;

export function ReferenceForm({
  reference,
  scope: initialScope,
  colorDepth,
  check,
  onDone,
  onCancel,
}: Props) {
  const [draft, setDraft] = useState<ReferenceDraft>(() => draftOf(reference));
  const [scope, setScope] = useState(initialScope);
  const [selected, setSelected] = useState(0);
  const [error, setError] = useState("");
  const { flags } = useBodyRows(10);
  const field = FIELDS[selected]!;

  const submit = () => {
    const result = parseReference(draft);
    if ("error" in result) return setError(result.error);
    const problem = check(scope, result.reference.name);
    if (problem) setError(problem);
    else onDone(scope, result.reference);
  };
  useInput((input, key) => {
    if (key.upArrow || (key.tab && key.shift))
      setSelected((i) => (i + FIELDS.length - 1) % FIELDS.length);
    else if (key.downArrow || key.tab) setSelected((i) => (i + 1) % FIELDS.length);
    else if (field !== "kind" && field !== "scope") return;
    else if (key.leftArrow || key.rightArrow || input === " ") {
      if (field === "scope") setScope((s) => (s === "user" ? "project" : "user"));
      else setDraft((d) => ({ ...d, kind: d.kind === "git" ? "path" : "git" }));
    } else if (key.return) submit();
    else if (key.escape) onCancel();
  });

  const labels = {
    name: "Name",
    kind: "Type",
    source: draft.kind === "git" ? "Git URL" : "Folder path",
    ref: "Tag, branch or SHA",
    about: "What it's for",
    scope: "Saved in",
  };
  return (
    <Screen
      title={reference ? `Reference: ${reference.name}` : "New reference"}
      keys="↑↓ field · ←→ or space switch · enter done · esc cancel"
      colorDepth={colorDepth}
      flags={flags}
    >
      {FIELDS.map((name) => (
        <Box key={name}>
          <Box width={23} flexShrink={0}>
            <Text color={name === field ? "cyan" : undefined}>
              {name === field ? "▸ " : "  "}
              {labels[name]}
            </Text>
          </Box>
          {name === "kind" ? (
            <Text>{draft.kind === "path" ? "● folder  ○ git" : "○ folder  ● git"}</Text>
          ) : name === "scope" ? (
            <Text>
              {scope === "user"
                ? `● ${SCOPE_LABELS.user}  ○ ${SCOPE_LABELS.project}`
                : `○ ${SCOPE_LABELS.user}  ● ${SCOPE_LABELS.project}`}
            </Text>
          ) : name === field ? (
            <TextInput
              key={name}
              initial={draft[name]}
              onChange={(value) => setDraft((d) => ({ ...d, [name]: value }))}
              onSubmit={submit}
              onCancel={onCancel}
            />
          ) : (
            <Text wrap="truncate" dimColor={!draft[name]}>
              {withoutLogins(draft[name]) ||
                (name === "ref" || name === "about" ? "optional" : "required")}
            </Text>
          )}
        </Box>
      ))}
      <Box marginTop={1}>
        <Text color="red">{error}</Text>
      </Box>
    </Screen>
  );
}
