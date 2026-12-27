export type DocsMapRule = { line: number; glob: string; doc: string };

export const DOCS_MAP_PATH = "docs/docs-map";

export function parseDocsMap(text: string) {
  return text.split("\n").flatMap((raw, i): DocsMapRule[] => {
    const [glob, doc] = raw.trim().split(/\s+/);
    if (!glob || glob.startsWith("#") || !doc) return [];
    return [{ line: i + 1, glob, doc }];
  });
}
