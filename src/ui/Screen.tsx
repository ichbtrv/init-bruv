import { Box, Text, useWindowSize } from "ink";
import type { ReactNode } from "react";
import { flagLines } from "./banner-art.ts";

const FLAG_ROWS = 4;

/** Rows left for content between the title and the keys. */
export function useBodyRows(minBody: number) {
  const { rows } = useWindowSize();
  const free = rows - 6;
  return {
    flags: free - FLAG_ROWS >= minBody,
    body: Math.max(3, free - FLAG_ROWS >= minBody ? free - FLAG_ROWS : free),
  };
}

type Props = {
  title: ReactNode;
  keys: string;
  colorDepth: number;
  flags: boolean;
  children: ReactNode;
};

export function Screen({ title, keys, colorDepth, flags, children }: Props) {
  const { columns, rows } = useWindowSize();
  return (
    <Box flexDirection="column" width={columns} height={rows}>
      {flags && flagLines(columns, colorDepth).map((line, i) => <Text key={i}>{line}</Text>)}
      <Box flexDirection="column" flexGrow={1} paddingX={2} paddingTop={1}>
        {typeof title === "string" ? <Text bold>{title}</Text> : title}
        <Box flexDirection="column" flexGrow={1} marginTop={1}>
          {children}
        </Box>
        <Text dimColor wrap="truncate">
          {keys}
        </Text>
      </Box>
    </Box>
  );
}

/** The part of a list that fits, kept around the selected row. */
export function visible<T>(items: readonly T[], selected: number, size: number) {
  const start = Math.max(0, Math.min(selected - Math.floor(size / 2), items.length - size));
  return { start, items: items.slice(start, start + size) };
}
