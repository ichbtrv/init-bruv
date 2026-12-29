import { DOCS_CHECKS, type DocsCheck } from "../domain/rules/rules.ts";
import { Picker } from "./Picker.tsx";

const HELP: Record<DocsCheck, string> = {
  frontmatter: "every page has a description",
  size: "no page is over the size limit",
  links: "relative links point at files in the repo",
  orphans: "another doc links to every page (CI only)",
  samples: "code samples import what the package exports (CI only)",
  budget: "fixes and chores don't grow the docs",
};
const ITEMS = DOCS_CHECKS.map((value) => ({ value, help: HELP[value] }));

type Props = {
  initial: readonly DocsCheck[];
  colorDepth: number;
  onDone: (checks: DocsCheck[]) => void;
  onCancel: () => void;
};

export function DocsChecksPicker(props: Props) {
  return (
    <Picker title="Docs checks" items={ITEMS} note="Select none to turn them all off." {...props} />
  );
}
