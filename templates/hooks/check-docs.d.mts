import type { Validation } from "./check-lib.mjs";

export type DocsTree = { files: ReadonlySet<string>; submodules?: readonly string[]; read: (path: string) => string };
export function prose(markdown: string): string;
export function relativeLinks(markdown: string): string[];
export function validateDocs(tree: DocsTree, checks: readonly string[]): Validation;
