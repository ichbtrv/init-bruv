import { Box, Text, useInput, useWindowSize } from "ink";
import { MIN_COLUMNS, MIN_ROWS, splashLines } from "./splash-art.ts";

export function Splash({ colorDepth, onContinue }: { colorDepth: number; onContinue: () => void }) {
  const { columns, rows } = useWindowSize();
  useInput(() => onContinue());
  const fits = columns >= MIN_COLUMNS && rows >= MIN_ROWS;
  const lines = fits ? splashLines(columns, rows, colorDepth) : ["INIT BRUV", "press any key, bruv"];
  return (
    <Box flexDirection="column">
      {lines.map((line, i) => (
        <Text key={i} wrap="truncate">
          {line}
        </Text>
      ))}
    </Box>
  );
}
