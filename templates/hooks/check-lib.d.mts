export type Failure = { file: string; line?: number; issue: string };
export type Validation = { failures: Failure[]; checkedCount: number };
export function globToRegExp(glob: string): RegExp;
