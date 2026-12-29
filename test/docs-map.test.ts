import { describe, expect, it } from "vitest";
import { parseDocsMap } from "../src/domain/rules/docs-map.ts";
import { globToRegExp } from "../templates/hooks/check-lib.mjs";

describe("parseDocsMap", () => {
  it("reads one rule per line and ignores comments, blanks and incomplete lines", () => {
    const text =
      "# comment\n\nsrc/server/* docs/internals/04_server.md\n  package.json   docs/internals/03_scripts.md  \nlonely\n#x y";
    expect(parseDocsMap(text)).toEqual([
      { line: 3, glob: "src/server/*", doc: "docs/internals/04_server.md" },
      { line: 4, glob: "package.json", doc: "docs/internals/03_scripts.md" },
    ]);
  });
});

describe("globToRegExp", () => {
  const matches = (glob: string, path: string) => globToRegExp(glob).test(path);

  it("uses case semantics: * also matches /", () => {
    expect(matches("src/server/*", "src/server/a/b.ts")).toBe(true);
    expect(matches("*.sql", "db/migrations/001.sql")).toBe(true);
    expect(matches("src/server/*", "src/client/a.ts")).toBe(false);
  });

  it("matches literals exactly", () => {
    expect(matches("package.json", "package.json")).toBe(true);
    expect(matches("package.json", "apps/web/package.json")).toBe(false);
    expect(matches("package.json", "packageXjson")).toBe(false);
  });

  it("supports ? and bracket expressions", () => {
    expect(matches("v?.txt", "v1.txt")).toBe(true);
    expect(matches("[Mm]akefile", "makefile")).toBe(true);
    expect(matches("[!M]akefile", "Makefile")).toBe(false);
  });
});
