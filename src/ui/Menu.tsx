import { Box, Text, useInput, useWindowSize } from "ink";
import { useState } from "react";
import { Screen, useBodyRows } from "./Screen.tsx";
import { TITLE_COLUMNS, TITLE_ROWS, titleLines } from "./banner-art.ts";

const ITEMS = [
  {
    key: "init",
    label: "Set up this project",
    help: "Write AGENTS.md, docs/ and the git hooks. Safe to re-run.",
  },
  { key: "config", label: "Config", help: "See and change every default." },
  { key: "references", label: "References", help: "Add, edit and sync what agents can read." },
  { key: "skills", label: "Skills", help: "See, add and remove what agents can follow." },
  { key: "doctor", label: "Doctor", help: "Check what is missing or out of date." },
  { key: "settings", label: "Settings", help: "Change how this menu looks." },
  { key: "quit", label: "Quit", help: "" },
] as const;
export type MenuChoice = (typeof ITEMS)[number]["key"];

type Props = {
  root: string;
  dryRun: boolean;
  numbers: boolean;
  colorDepth: number;
  initial: MenuChoice;
  onChoose: (choice: MenuChoice) => void;
};

export function Menu({ root, dryRun, numbers, colorDepth, initial, onChoose }: Props) {
  const [selected, setSelected] = useState(() => ITEMS.findIndex(({ key }) => key === initial));
  const { columns, rows } = useWindowSize();
  const fits = rows >= 20 && columns >= TITLE_COLUMNS;
  const { flags } = useBodyRows(ITEMS.length + (fits ? TITLE_ROWS + 3 : 2));
  useInput((input, key) => {
    const numbered = numbers ? ITEMS[Number(input) - 1] : undefined;
    if (key.upArrow || input === "k") setSelected((i) => (i + ITEMS.length - 1) % ITEMS.length);
    else if (key.downArrow || input === "j") setSelected((i) => (i + 1) % ITEMS.length);
    else if (key.return) onChoose(ITEMS[selected]!.key);
    else if (input === "q" || key.escape) onChoose("quit");
    else if (numbered) onChoose(numbered.key);
  });

  return (
    <Screen
      title={
        fits ? (
          <Box flexDirection="column" marginY={1}>
            {titleLines(colorDepth).map((line, i) => (
              <Text key={i}>{line}</Text>
            ))}
          </Box>
        ) : (
          "INIT BRUV"
        )
      }
      keys={`↑↓ move · enter choose${numbers ? ` · 1-${ITEMS.length} jump` : ""} · q quit`}
      colorDepth={colorDepth}
      flags={flags}
    >
      <Text dimColor wrap="truncate-start">
        {dryRun ? "(dry run) " : ""}
        {root}
      </Text>
      <Box flexDirection="column" marginTop={1}>
        {ITEMS.map(({ key, label, help }, i) => (
          <Text key={key} wrap="truncate" color={i === selected ? "cyan" : undefined}>
            {i === selected ? "▸ " : "  "}
            {numbers ? `${i + 1}. ` : ""}
            {label.padEnd(22)}
            <Text dimColor>{help}</Text>
          </Text>
        ))}
      </Box>
    </Screen>
  );
}
