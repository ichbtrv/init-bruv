#!/usr/bin/env node
// managed by init-bruv v{{version}} — do not edit
/**
 * Validates the code samples in the docs against what this repo's own packages
 * export.
 *
 * Samples are the most-copied part of the docs, and the cheapest way for one to
 * rot is to import something that no longer exists. Most samples are fragments,
 * so only their imports are checked, not their types: each import path must be
 * in the package's `exports`, and each imported name must be one it exports.
 *
 * It stays silent where it can't be sure, such as a CommonJS entry. Build the
 * package first if its `exports` point at built files.
 *
 *   node .githooks/check-doc-samples.mjs    every tracked doc
 */
import { existsSync, readFileSync } from "node:fs";
import { posix } from "node:path";
import {
  gitTree,
  isDoc,
  matchPattern,
  parseAll,
  parseJson,
  pickTarget,
  plural,
  report,
  runCheck,
} from "./check-lib.mjs";
import { scanCode } from "./check-imports.mjs";

const NAME = "check-doc-samples";
const HELP = "Fix the import, or add the export to the package.";

const isInput = (file) => isDoc(file) || posix.basename(file) === "package.json";

function stripComments(source) {
  const { code, strings } = scanCode(source);
  return code.replace(/"(\d+)"/g, (_, index) => `"${strings[index]}"`);
}

/** `tree` is `{ files: Set<string>, read(path): string }`, with paths relative to the repo root. */
export function validateSamples(tree) {
  const docs = [...tree.files].filter(isDoc);
  const failures = [];
  let checkedCount = 0;

  const packages = new Map();
  for (const path of [...tree.files].filter(
    (file) => posix.basename(file) === "package.json" && !file.includes("node_modules/"),
  )) {
    const manifest = parseJson(tree.read(path));
    const isLibrary =
      manifest?.name && (manifest.exports ?? manifest.types ?? manifest.typings ?? manifest.main);
    if (isLibrary && !packages.has(manifest.name))
      packages.set(manifest.name, { path, manifest, dir: posix.dirname(path) });
  }

  for (const file of docs) {
    for (const { from, names } of sampleImports(tree.read(file))) {
      const name = packageName(from);
      const pkg = packages.get(name);
      if (!pkg) continue;
      checkedCount += 1;
      const entry = resolveEntry(pkg.manifest, `.${from.slice(name.length)}`);
      if (entry === undefined) {
        failures.push({ file, issue: `imports \`${from}\`, which ${pkg.path} doesn't export` });
        continue;
      }
      if (entry === "unknown" || !names.length) continue;
      const source = findModule(posix.join(pkg.dir, entry));
      if (!source) {
        failures.push({
          file: pkg.path,
          issue: `${entry} doesn't exist, so samples that import \`${from}\` can't be checked. Build the package first`,
        });
        continue;
      }
      const exported = exportsOf(source);
      if (!exported) continue;
      for (const imported of names) {
        if (!exported.has(imported))
          failures.push({ file, issue: `\`${from}\` does not export \`${imported}\`` });
      }
    }
  }
  return { failures: unique(failures), checkedCount };
}

const packageName = (path) =>
  path
    .split("/")
    .slice(0, path.startsWith("@") ? 2 : 1)
    .join("/");

function unique(failures) {
  return [
    ...new Map(failures.map((failure) => [`${failure.file}\0${failure.issue}`, failure])).values(),
  ];
}

function sampleImports(markdown) {
  const blocks = markdown.matchAll(
    /^[ \t]*(```+|~~~+)[ \t]*(?:tsx?|mts|cts|typescript|jsx?|mjs|cjs|javascript)\b[^\n]*\n([\s\S]*?)^[ \t]*\1/gm,
  );
  return [...blocks].flatMap((block) => {
    const code = stripComments(block[2]);
    const statements = code.matchAll(
      /^\s*(?:import|export)\s*(?:type\s+(?!from\b))?([\w$]+)?\s*,?\s*(?:\{([^}]*)\}|\*(?:\s*as\s+[\w$]+)?)?\s*from\s*["']([^"']+)["']/gm,
    );
    const pathOnly = code.matchAll(
      /(?:^\s*import\s*|\b(?:import|require)\s*\(\s*)["']([^"']+)["']/gm,
    );
    return [
      ...[...statements].map(([, byDefault, list, from]) => ({
        from,
        names: [...(byDefault ? ["default"] : []), ...listed(list).map(({ name }) => name)],
      })),
      ...[...pathOnly].map(([, from]) => ({ from, names: [] })),
    ];
  });
}

/** The entries of `{ a, type b, c as d }`. */
function listed(list = "") {
  return list.split(",").flatMap((item) => {
    const [name, alias] = item
      .trim()
      .replace(/^type\s+(?!as\b)/, "")
      .split(/\s+as\s+/);
    return name ? [{ name, alias: alias ?? name }] : [];
  });
}

/** The file behind an import path, undefined when the package doesn't export it, or "unknown" when package.json can't tell. */
function resolveEntry(manifest, subpath) {
  const { exports } = manifest;
  if (exports === undefined)
    return subpath === "." ? (manifest.types ?? manifest.typings ?? manifest.main) : "unknown";
  const hasSubpaths =
    typeof exports === "object" &&
    exports !== null &&
    !Array.isArray(exports) &&
    Object.keys(exports).some((key) => key.startsWith("."));
  const map = hasSubpaths ? exports : { ".": exports };
  const match = matchPattern(map, subpath);
  return match && pickTarget(match.value)?.replaceAll("*", match.star);
}

/** Prefers type declarations over the JavaScript next to them. */
function findModule(path) {
  const stem = path.replace(/\.([cm]?)[jt]sx?$/, "");
  const kind = path.match(/\.([cm]?)[jt]sx?$/)?.[1] ?? "";
  return [
    `${stem}.d.${kind}ts`,
    path,
    `${stem}.${kind}ts`,
    `${stem}.tsx`,
    `${stem}.js`,
    `${stem}/index.d.ts`,
    `${stem}/index.ts`,
    `${stem}/index.js`,
  ].find((candidate) => /\.[cm]?[jt]sx?$/.test(candidate) && existsSync(candidate));
}

/** Every name a module exports, or undefined when that can't be read from its text, so nothing is reported by guesswork. */
function exportsOf(path, seen = new Set()) {
  if (seen.has(path)) return new Set();
  seen.add(path);
  const code = stripComments(readFileSync(path, "utf8"));
  if (
    !/\bexport\b/.test(code) ||
    /\bexport\s*=/.test(code) ||
    /\bexport\s+(?:declare\s+)?(?:const|let|var)\s*[{[]/.test(code)
  )
    return undefined;
  const names = new Set();
  if (/\bexport\s+default\b/.test(code)) names.add("default");
  for (const [, list] of code.matchAll(/\bexport\s+(?:type\s*)?\{([^}]*)\}/g))
    for (const { alias } of listed(list)) names.add(alias);
  for (const [, name] of code.matchAll(/\bexport\s+(?:type\s+)?\*\s*as\s+([\w$]+)/g))
    names.add(name);
  for (const [, name] of code.matchAll(
    /\bexport\s+(?:(?:declare|abstract|async)\s+)*(?:const\s+enum|const|let|var|function\s*\*?|class|interface|type|enum|namespace|module)\s+([\w$]+)/g,
  ))
    names.add(name);
  for (const [line] of code.matchAll(/\bexport\s+(?:declare\s+)?(?:const|let|var)\s.*/g))
    for (const [, name] of line.matchAll(/,\s*([\w$]+)/g)) names.add(name);
  for (const [, from] of code.matchAll(/\bexport\s+(?:type\s+)?\*\s*from\s*["']([^"']+)["']/g)) {
    const next = from.startsWith(".")
      ? findModule(posix.join(posix.dirname(path), from))
      : undefined;
    const more = next && exportsOf(next, seen);
    if (!more) return undefined;
    for (const name of more) if (name !== "default") names.add(name);
  }
  return names;
}

function main(argv) {
  parseAll(NAME, argv);
  const { failures, checkedCount } = validateSamples(gitTree(isInput));
  return report(NAME, failures, {
    ok: `${plural(checkedCount, "import")} in code samples resolve.`,
    help: HELP,
  });
}

await runCheck(NAME, import.meta.url, main);
