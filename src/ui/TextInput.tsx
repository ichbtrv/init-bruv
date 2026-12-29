import { Text, useInput, usePaste } from "ink";
import { useRef, useState } from "react";

type Props = {
  initial: string;
  onChange?: (value: string) => void;
  onSubmit: (value: string) => void;
  onCancel: () => void;
};

export function TextInput({ initial, onChange, onSubmit, onCancel }: Props) {
  const [shown, setShown] = useState({ chars: [...initial], cursor: [...initial].length });
  const latestBeforeRender = useRef(shown);

  const edit = (chars: string[], cursor: number) => {
    const next = { chars, cursor: Math.max(0, Math.min(chars.length, cursor)) };
    latestBeforeRender.current = next;
    onChange?.(chars.join(""));
    setShown(next);
  };
  const insert = (value: string) => {
    const { chars, cursor } = latestBeforeRender.current;
    const added = [...value.replace(/\s+/g, " ")];
    edit([...chars.slice(0, cursor), ...added, ...chars.slice(cursor)], cursor + added.length);
  };

  usePaste((pasted) => insert(pasted.trim()));
  useInput((input, key) => {
    const { chars, cursor } = latestBeforeRender.current;
    if (key.return) return onSubmit(chars.join(""));
    if (key.escape) return onCancel();
    if (key.leftArrow) return edit(chars, cursor - 1);
    if (key.rightArrow) return edit(chars, cursor + 1);
    if (key.home || (key.ctrl && input === "a")) return edit(chars, 0);
    if (key.end || (key.ctrl && input === "e")) return edit(chars, chars.length);
    if (key.ctrl && input === "u") return edit(chars.slice(cursor), 0);
    // Terminals send the same code for backspace that Ink reports as delete.
    if (key.backspace || key.delete)
      return cursor > 0
        ? edit([...chars.slice(0, cursor - 1), ...chars.slice(cursor)], cursor - 1)
        : undefined;
    if (key.ctrl || key.meta || key.tab || key.upArrow || key.downArrow || !input) return;
    insert(input);
  });

  const { chars, cursor } = shown;
  return (
    <Text wrap="truncate-start">
      {chars.slice(0, cursor).join("")}
      <Text inverse>{chars[cursor] ?? " "}</Text>
      {chars.slice(cursor + 1).join("")}
    </Text>
  );
}
