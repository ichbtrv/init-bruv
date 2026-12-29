import type { CiProject } from "../domain/planning/ci.ts";
import { Picker } from "./Picker.tsx";

type Props = {
  suggested: CiProject["suggested"];
  initial: readonly string[];
  colorDepth: number;
  onDone: (commands: string[]) => void;
  onCancel: () => void;
};

export function CiCommandsPicker({ suggested, ...props }: Props) {
  return (
    <Picker
      title="CI commands"
      items={suggested.map(({ command, source }) => ({ value: command, help: `from ${source}` }))}
      note="CI installs your dependencies first. Push checks use what is installed. The checks in .githooks run last."
      addLabel="Add a command"
      parseItem={(text) => text.trim() || undefined}
      {...props}
    />
  );
}
