import { Text, useInput, useWindowSize } from "ink";
import { useEffect, useState } from "react";
import { wrap } from "../domain/planning/wrap.ts";
import { Screen, useBodyRows } from "./Screen.tsx";

type Props = {
  title: string;
  busy: string;
  colorDepth: number;
  load: () => string;
  onBack: () => void;
};

const color = (line: string) =>
  /^(✗|failed)/.test(line) ? "red" : /^(✓|added|updated)/.test(line) ? "green" : undefined;

/** Runs a command and shows its output, scrollable. */
export function Report({ title, busy, colorDepth, load, onBack }: Props) {
  const [lines, setLines] = useState<string[]>();
  const [top, setTop] = useState(0);
  const { flags, body } = useBodyRows(16);
  useEffect(() => {
    // The commands block, so let the busy line reach the screen first.
    const timer = setTimeout(() => {
      try {
        setLines(load().split("\n"));
      } catch (error) {
        setLines([`failed ${error instanceof Error ? error.message : String(error)}`]);
      }
    }, 50);
    return () => clearTimeout(timer);
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- the command runs once per screen, not on every render that passes a new load
  }, []);
  const { columns } = useWindowSize();
  const rows = (lines ?? [busy]).flatMap((line) =>
    wrap(line, columns - 4).map((text) => ({ text, color: color(line) })),
  );
  const last = Math.max(0, rows.length - body);
  useInput((input, key) => {
    if (key.upArrow || input === "k") setTop((n) => Math.max(0, n - 1));
    else if (key.downArrow || input === "j") setTop((n) => Math.min(last, n + 1));
    else if (lines && (key.escape || key.return || input === "q")) onBack();
  });
  return (
    <Screen
      title={title}
      keys={`${last ? "↑↓ scroll · " : ""}esc back`}
      colorDepth={colorDepth}
      flags={flags}
    >
      {rows.slice(top, top + body).map((row, i) => (
        <Text key={i} wrap="truncate" color={row.color}>
          {row.text || " "}
        </Text>
      ))}
    </Screen>
  );
}
