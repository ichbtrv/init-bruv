export type ArchitectureRule = { line: number; kind: string; globs: string[]; reason: string; key: string; matches: ((path: string) => boolean)[] };
export function parseRules(text: string): { rules: ArchitectureRule[]; errors: string[] };
