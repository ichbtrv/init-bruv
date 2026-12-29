import { accessSync, constants, existsSync, lstatSync, readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { loadCatalog } from "../../../templates/hooks/check-safety.mjs";

export const pathExists = (path: string) => existsSync(path);
export const readText = (file: string) => readFileSync(file, "utf8");

export function isExecutable(file: string) {
  try {
    accessSync(file, constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

export function readIfExists(file: string) {
  try {
    return readFileSync(file, "utf8");
  } catch {
    return undefined;
  }
}

export const readOrEmpty = (file: string) => readIfExists(file) ?? "";

export function isFileOnDisk(root: string, path: string) {
  const found = lstatSync(join(root, path), { throwIfNoEntry: false });
  return found !== undefined && !found.isDirectory();
}

export function readWorkflows(root: string) {
  const dir = ".github/workflows";
  if (!existsSync(join(root, dir))) return [];
  return readdirSync(join(root, dir))
    .filter((name) => /\.ya?ml$/.test(name))
    .map((name) => ({ file: `${dir}/${name}`, text: readOrEmpty(join(root, dir, name)) }));
}

export function markdownDocs(root: string) {
  const out = ["AGENTS.md", "README.md"].filter((file) => existsSync(join(root, file)));
  const walk = (dir: string) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (entry.name.endsWith(".md")) out.push(relative(root, full));
    }
  };
  if (existsSync(join(root, "docs"))) walk(join(root, "docs"));
  return out;
}

export const readRegressions = (root: string) => loadCatalog(root);
