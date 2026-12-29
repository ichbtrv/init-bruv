import { randomBytes } from "node:crypto";
import { chmodSync, lstatSync, realpathSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { refusedLink } from "../../domain/rules/paths.ts";

export function isLink(path: string) {
  try {
    return lstatSync(path, { throwIfNoEntry: false })?.isSymbolicLink() ?? false;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOTDIR") return false;
    throw error;
  }
}

export function safePath(root: string, path: string, { replacesLink = false } = {}) {
  const base = realpathSync(root);
  const target = resolve(base, path);
  const inside = relative(base, target);
  const parts = inside.split(sep);
  if (!inside || isAbsolute(inside) || parts[0] === "..")
    throw new Error(`${path} leads outside the project, so it was left alone`);
  const link = refusedLink((replacesLink ? parts.slice(0, -1) : parts).join("/"), (component) =>
    isLink(join(base, component)),
  );
  if (link)
    throw new Error(
      `${link} is a symlink, which could lead outside the project, so ${path} was left alone. Replace the link with a real file or folder, then try again`,
    );
  return target;
}

export function tempPath(dir: string, name: string) {
  return join(dir, `.tmp-${name}-${randomBytes(4).toString("hex")}`);
}

export function replaceFile(target: string, content: string | Uint8Array, mode?: number) {
  const temp = tempPath(dirname(target), basename(target));
  try {
    writeFileSync(temp, content, { flag: "wx", flush: true });
    if (mode !== undefined) chmodSync(temp, mode);
    renameSync(temp, target);
  } catch (error) {
    rmSync(temp, { force: true });
    throw error;
  }
}
