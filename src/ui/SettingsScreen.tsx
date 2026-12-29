import { Box, Text, useInput } from "ink";
import { useState } from "react";
import { effective, formatValue, setOption, SETTINGS } from "../domain/config/config-edit.ts";
import type { ConfigSession, Status } from "./config-session.ts";
import { Screen, useBodyRows } from "./Screen.tsx";

type Props = { session: ConfigSession; colorDepth: number; onBack: () => void };

/** How this app itself looks. Edits go to the user config. */
export function SettingsScreen({ session, colorDepth, onBack }: Props) {
  const { sources, draft, changed, dryRun } = session;
  const [selected, setSelected] = useState(0);
  const [status, setStatus] = useState<Status>();
  const { flags } = useBodyRows(10);
  const setting = SETTINGS[selected]!;

  useInput((input, key) => {
    if (key.upArrow || input === "k")
      setSelected((i) => (i + SETTINGS.length - 1) % SETTINGS.length);
    else if (key.downArrow || input === "j") setSelected((i) => (i + 1) % SETTINGS.length);
    else if (input === "s") setStatus(session.save());
    else if (key.return || input === " ") {
      if (sources.user.errors.length)
        return setStatus({
          text: `${sources.user.file} has errors. Fix them by hand first.`,
          bad: true,
        });
      session.update({
        user: setOption(draft.user, setting.key, draft.user[setting.key] ? undefined : true),
      });
      setStatus(undefined);
    } else if (key.escape || input === "q") {
      const result = changed.length ? session.save() : undefined;
      if (result?.bad) setStatus(result);
      else onBack();
    }
  });

  return (
    <Screen
      title={`Settings${dryRun ? "  (dry run)" : ""}`}
      keys="↑↓ move · enter switch · esc save and go back"
      colorDepth={colorDepth}
      flags={flags}
    >
      {SETTINGS.map((s, i) => (
        <Box key={s.key}>
          <Box width={26} flexShrink={0}>
            <Text color={i === selected ? "cyan" : undefined}>
              {i === selected ? "▸ " : "  "}
              {s.label}
            </Text>
          </Box>
          <Text>{effective(s.key, draft)?.value ? "● on   ○ off" : "○ on   ● off"}</Text>
        </Box>
      ))}
      <Box marginTop={1} flexDirection="column">
        <Text dimColor>{setting.help}</Text>
        {draft.project[setting.key] !== undefined && (
          <Text color="yellow">{`This project's config sets it to ${formatValue(draft.project[setting.key])}, which wins here.`}</Text>
        )}
        <Text color={status?.bad ? "red" : "green"}>{status?.text ?? " "}</Text>
      </Box>
    </Screen>
  );
}
