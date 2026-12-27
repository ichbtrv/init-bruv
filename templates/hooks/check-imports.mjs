#!/usr/bin/env node
// managed by init-bruv v{{version}} — do not edit
/**
 * Finds what a JavaScript or TypeScript file imports, and the repo file or
 * package each import leads to. Shared by the checks; running it does nothing.
 *
 * It scans text instead of using a parser, because a target project's
 * TypeScript may be missing or a version without a JavaScript API we know.
 */
import { builtinModules } from "node:module";
import { posix } from "node:path";
import { matchPattern, parseJson, pickTarget } from "./check-lib.mjs";

export const isSource = (file) => /\.[cm]?[jt]sx?$/.test(file);
export const isManifest = (file) =>
  posix.basename(file) === "package.json" && !file.includes("node_modules/");

/**
 * The code with each string replaced by `"<index in strings>"`, and with comments, templates and
 * regular expressions left out. Lines stay where they were.
 */
export function scanCode(source) {
  const strings = [];
  let code = "";
  let i = 0;
  const blank = (text) => text.replace(/[^\n]/g, " ");
  // Each `${` of a template goes back to plain code, until its closing brace.
  const templates = [];
  const skipTemplate = () => {
    const start = i;
    while (i < source.length && source[i] !== "`" && !source.startsWith("${", i))
      i += source[i] === "\\" ? 2 : 1;
    code += blank(source.slice(start, i));
    if (source[i] === "`") i += 1;
    else if (i < source.length) {
      i += 2;
      templates.push(0);
      code += "(";
    }
  };
  while (i < source.length) {
    const c = source[i];
    const two = source.slice(i, i + 2);
    if (two === "//" || two === "/*") {
      const end = two === "//" ? source.indexOf("\n", i) : source.indexOf("*/", i + 2);
      const stop = end === -1 ? source.length : two === "//" ? end : end + 2;
      code += blank(source.slice(i, stop));
      i = stop;
    } else if (c === '"' || c === "'") {
      let end = i + 1;
      while (end < source.length && source[end] !== c && source[end] !== "\n")
        end += source[end] === "\\" ? 2 : 1;
      code += `"${strings.push(source.slice(i + 1, end)) - 1}"`;
      i = source[end] === c ? end + 1 : end;
    } else if (c === "`") {
      i += 1;
      skipTemplate();
    } else if (
      c === "/" &&
      /(?:^|[(,=:[!&|?{};+\-*%~^<>]|\b(?:return|typeof|case|of|in|do|else))\s*$/.test(
        code.slice(-20),
      )
    ) {
      const regex = /^\/(?:\\.|\[(?:\\.|[^\]\\\n])*\]|[^/\\\n[])+\//.exec(
        source.slice(i, i + 2000),
      );
      code += " ";
      i += regex ? regex[0].length : 1;
    } else {
      if (templates.length && c === "{") templates[templates.length - 1] += 1;
      if (templates.length && c === "}" && templates[templates.length - 1]-- === 0) {
        templates.pop();
        code += ")";
        i += 1;
        skipTemplate();
        continue;
      }
      code += c;
      i += 1;
    }
  }
  return { code, strings };
}

/** The import paths in a file with their lines. Comments, templates and ordinary strings never count. */
export function importsOf(source) {
  const { code, strings } = scanCode(source);
  const found = code.matchAll(
    /\b(?:import|export)\b[^";]*?\bfrom\s*"(\d+)"|\bimport\s*"(\d+)"|(?<![.\w$])(?:import|require)\s*\(\s*"(\d+)"/g,
  );
  return [...found].map((match) => ({
    path: strings[Number(match[1] ?? match[2] ?? match[3])],
    line: code.slice(0, match.index + match[0].length).split("\n").length,
  }));
}

/** Turns an import path into the repo file it leads to, or the package it names. */
export function createResolver(tree) {
  const manifests = [...tree.files]
    .filter(isManifest)
    .map((path) => ({ dir: posix.dirname(path), json: parseJson(tree.read(path)) ?? {} }));
  const workspaces = new Map(
    manifests.filter(({ json }) => json.name).map(({ dir, json }) => [json.name, dir]),
  );
  const configs = new Map();

  const asFile = (path) => {
    const stem = path.replace(/\.[cm]?jsx?$/, "");
    const extensions = ["ts", "tsx", "mts", "cts", "d.ts", "js", "jsx", "mjs", "cjs", "json"];
    return [
      path,
      ...[stem, path, `${path}/index`].flatMap((base) => extensions.map((ext) => `${base}.${ext}`)),
    ].find((file) => tree.files.has(file));
  };
  const nearest = (file, find) => {
    for (let dir = posix.dirname(file); ; dir = posix.dirname(dir)) {
      const found = find(dir);
      if (found !== undefined || dir === ".") return found;
    }
  };
  const optionsOf = (path, children = []) => {
    const { compilerOptions = {}, extends: parents = [] } = parseJson(tree.read(path)) ?? {};
    const { baseUrl, paths } = compilerOptions;
    const dir = posix.dirname(path);
    const inherited = [parents]
      .flat()
      .filter((parent) => parent.startsWith("."))
      .map((parent) =>
        [posix.join(dir, parent), posix.join(dir, `${parent}.json`)].find((file) =>
          tree.files.has(file),
        ),
      )
      .filter((parent) => parent && parent !== path && !children.includes(parent))
      .map((parent) => optionsOf(parent, [...children, path]));
    return Object.assign(
      {},
      ...inherited,
      baseUrl && { baseUrl: posix.join(dir, baseUrl) },
      paths && { paths, pathsDir: dir },
    );
  };
  const aliasesOf = (path, seen = new Set()) => {
    if (seen.has(path) || !tree.files.has(path)) return undefined;
    seen.add(path);
    const { baseUrl, paths = {}, pathsDir } = optionsOf(path);
    const base = baseUrl ?? pathsDir;
    if (base) return { base, paths, hasBaseUrl: baseUrl !== undefined };
    const dir = posix.dirname(path);
    const { references = [] } = parseJson(tree.read(path)) ?? {};
    const others = references.flatMap(({ path: to = "" }) => [
      posix.join(dir, to),
      posix.join(dir, to, "tsconfig.json"),
    ]);
    for (const other of others) {
      const found = aliasesOf(other, seen);
      if (found) return found;
    }
    return undefined;
  };
  const configFor = (file) =>
    nearest(file, (dir) => {
      const path = ["tsconfig.json", "jsconfig.json"]
        .map((name) => posix.join(dir, name))
        .find((name) => tree.files.has(name));
      if (!path) return undefined;
      if (!configs.has(path)) configs.set(path, aliasesOf(path) ?? null);
      return configs.get(path);
    });

  return (file, path) => {
    const inRepo = (to) => [asFile(posix.normalize(to)) ?? posix.normalize(to)];
    if (path.startsWith(".")) return inRepo(posix.join(posix.dirname(file), path));
    if (path.startsWith("#")) {
      const manifest = nearest(file, (dir) => manifests.find((m) => m.dir === dir));
      const match = manifest?.json.imports && matchPattern(manifest.json.imports, path);
      const target = match && pickTarget(match.value)?.replaceAll("*", match.star);
      if (target)
        return target.startsWith(".") ? inRepo(posix.join(manifest.dir, target)) : [target];
    }
    const config = configFor(file);
    if (config) {
      const match = matchPattern(config.paths, path);
      const targets = (Array.isArray(match?.value) ? match.value : []).map((to) =>
        posix.join(config.base, to.replace("*", match.star)),
      );
      const existing =
        targets.map(asFile).find(Boolean) ??
        (config.hasBaseUrl ? asFile(posix.join(config.base, path)) : undefined);
      if (existing) return [existing];
      // `*` as a key only adds places to look, so a package that isn't found there is still a package.
      if (targets.length && match.star !== path) return inRepo(targets[0]);
    }
    const name = path
      .split("/")
      .slice(0, path.startsWith("@") ? 2 : 1)
      .join("/");
    if (workspaces.has(name))
      return inRepo(posix.join(workspaces.get(name), path.slice(name.length + 1) || "index"));
    const builtin = path.startsWith("node:") || builtinModules.includes(name);
    return builtin
      ? [`node:${path.replace(/^node:/, "")}`, `node:${name.replace(/^node:/, "")}`]
      : [path, name];
  };
}
