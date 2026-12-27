import type { DocsTree } from "./check-docs.mjs";
import type { Validation } from "./check-lib.mjs";

export function validateDocSizes(tree: DocsTree, maxBytes: number): Validation;
