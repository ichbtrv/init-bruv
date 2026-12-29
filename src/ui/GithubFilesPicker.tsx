import { addsWorkflow, GITHUB_FILES, type GithubFile } from "../domain/planning/github-files.ts";
import { Picker } from "./Picker.tsx";

const HELP: Record<GithubFile, string> = {
  "issue-templates": "forms for a bug, a feature and a PRD; blank issues are off",
  "pr-template": "problem, change and verification",
  "pr-title": "check that PR titles follow the commit rules",
  "pr-size": "label each PR by how many lines it changes",
  "stale-issues": "close 'needs more info' issues after 14 days",
};
const ITEMS = GITHUB_FILES.map((value) => ({
  value,
  help: `${addsWorkflow(value) ? "workflow: " : ""}${HELP[value]}`,
}));

type Props = {
  initial: readonly GithubFile[];
  colorDepth: number;
  onDone: (files: GithubFile[]) => void;
  onCancel: () => void;
};

export function GithubFilesPicker(props: Props) {
  return (
    <Picker
      title="GitHub files"
      items={ITEMS}
      note="Workflows run in GitHub Actions. With CI on, issue-templates adds one too."
      {...props}
    />
  );
}
