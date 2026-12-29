export const BRANCH_PATTERN = String.raw`^\s*(?![\s./-]|HEAD\s*$)(?![\s\S]*(?:\.\.|@\{|\/[./]|\.lock(?:\/|\s*$)))[^\x00-\x20\x7f~^:?*\[\\]*[^\x00-\x20\x7f~^:?*\[\\\s./]\s*$`;
export const BRANCH_EXPECTED =
  "a branch name Git accepts, such as main or release/v1, and not a pattern such as release/*";

export const isBranchName = (name: string) => new RegExp(BRANCH_PATTERN, "u").test(name);

export function parseBranches(list: string): { branches: string[] } | { error: string } {
  const branches = list
    .split(",")
    .map((name) => name.trim())
    .filter(Boolean);
  if (!branches.length) return { error: "Enter at least one branch." };
  const invalid = branches.filter((name) => !isBranchName(name));
  return invalid.length
    ? {
        error: `Not a branch name: ${invalid.map((name) => JSON.stringify(name)).join(", ")}. Use ${BRANCH_EXPECTED}.`,
      }
    : { branches };
}
