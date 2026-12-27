import { Text, useInput } from "ink";

type Props = { question: string; onSave: () => void; onDiscard?: () => void; onCancel: () => void };

export function SavePrompt({ question, onSave, onDiscard, onCancel }: Props) {
  useInput((input, key) => {
    if (/^y$/i.test(input) || key.return) onSave();
    else if (onDiscard && /^n$/i.test(input)) onDiscard();
    else if (key.escape) onCancel();
  });
  return (
    <Text color="yellow">
      {question} y yes{onDiscard ? " · n discard" : ""} · esc keep editing
    </Text>
  );
}
