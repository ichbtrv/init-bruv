import { Box, Text, useInput } from "ink";
import { useState } from "react";
import { Screen, useBodyRows, visible } from "./Screen.tsx";
import { TextInput } from "./TextInput.tsx";

type Props<T extends string> = {
  title: string;
  items: readonly { value: T; help: string }[];
  initial: readonly T[];
  note: string;
  /** Label of a last row that adds an item of the developer's own. */
  addLabel?: string;
  /** Reads the text typed for a new item. */
  parseItem?: (text: string) => T | undefined;
  /** Opens a page of its own for a new item, instead of typing it in the row. */
  onAdd?: (checked: T[]) => void;
  colorDepth: number;
  onDone: (values: T[]) => void;
  onCancel: () => void;
};

/** A page to select any number of items from a list. */
export function Picker<T extends string>({
  title,
  items,
  initial,
  note,
  addLabel,
  parseItem,
  onAdd,
  colorDepth,
  onDone,
  onCancel,
}: Props<T>) {
  const [row, setRow] = useState(0);
  const [added, setAdded] = useState<T[]>([]);
  const [checked, setChecked] = useState<ReadonlySet<T>>(new Set(initial));
  const [adding, setAdding] = useState(false);
  const { flags, body } = useBodyRows(20);

  const known = new Set(items.map(({ value }) => value));
  const all = [
    ...items,
    ...[...new Set([...initial, ...added])]
      .filter((value) => !known.has(value))
      .map((value) => ({ value, help: "added by you" })),
  ];
  const rowCount = all.length + (addLabel ? 1 : 0);
  const item = all[row];
  const width = Math.max(13, ...all.map(({ value }) => value.length)) + 1;

  const picked = () => all.map(({ value }) => value).filter((value) => checked.has(value));

  useInput(
    (input, key) => {
      if (key.upArrow || input === "k") setRow((i) => (i + rowCount - 1) % rowCount);
      else if (key.downArrow || input === "j") setRow((i) => (i + 1) % rowCount);
      else if (key.escape || input === "q") onCancel();
      else if (!item && (input === " " || key.return)) {
        if (onAdd) onAdd(picked());
        else setAdding(true);
      } else if (input === " " && item)
        setChecked(
          (old) =>
            new Set(
              all
                .map(({ value }) => value)
                .filter((value) => old.has(value) !== (value === item.value)),
            ),
        );
      else if (key.return) onDone(picked());
    },
    { isActive: !adding },
  );

  const add = (text: string) => {
    const value = parseItem?.(text);
    setAdding(false);
    if (value === undefined) return;
    setAdded((old) => [...old, value]);
    setChecked((old) => new Set([...old, value]));
    // Back on a command, so that enter means done again.
    setRow(0);
  };

  const rows = [
    ...all.map(({ value, help }, i) => (
      <Text key={value} wrap="truncate">
        <Text
          color={i === row ? "cyan" : undefined}
        >{`${i === row ? "▸" : " "} ${checked.has(value) ? "●" : "○"} ${value.padEnd(width)}`}</Text>
        <Text dimColor>{help}</Text>
      </Text>
    )),
    ...(addLabel
      ? [
          <Box key="add row">
            <Text color={item ? undefined : "cyan"}>{`${item ? " " : "▸"} + `}</Text>
            {adding ? (
              <TextInput initial="" onSubmit={add} onCancel={() => setAdding(false)} />
            ) : (
              <Text>{addLabel}</Text>
            )}
          </Box>,
        ]
      : []),
  ];
  return (
    <Screen
      title={title}
      keys={
        adding
          ? "enter add · esc cancel"
          : item
            ? "↑↓ move · space select · enter done · esc cancel"
            : "↑↓ move · enter add · esc cancel"
      }
      colorDepth={colorDepth}
      flags={flags}
    >
      {visible(rows, row, Math.max(1, body - 3)).items}
      <Box marginTop={1}>
        <Text dimColor wrap="truncate">
          {note}
        </Text>
      </Box>
    </Screen>
  );
}
