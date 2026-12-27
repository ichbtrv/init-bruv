export type Bump = "patch" | "minor" | "major";
export type Commit = { hash: string; type: string | undefined; scope: string | undefined; text: string; breaking: boolean };

export function parseCommit(commit: { hash: string; subject: string; body: string }): Commit;
export function bumpFor(commits: Commit[]): Bump | undefined;
export function nextVersion(last: string, bump: Bump): string;
export function latestVersion(tags: string[]): string | undefined;
export function releaseNotes(commits: Commit[]): string;
export function planRelease(input: { tags: string[]; commits: Commit[]; bump: Bump | "auto" }): { version?: string; notes?: string; problem?: string };
