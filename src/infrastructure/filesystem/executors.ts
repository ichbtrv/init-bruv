import { chmodSync, mkdirSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import type { Executors } from "../../domain/planning/plan.ts";
import { replaceFile, safePath } from "./safe-files.ts";

function pathWithParent(root: string, path: string) {
  const target = safePath(root, path);
  mkdirSync(dirname(target), { recursive: true });
  return target;
}

export const fileExecutors = {
  create: ({ path, content, executable }, root) => {
    const target = pathWithParent(root, path);
    writeFileSync(target, content, { flag: "wx" });
    if (executable) chmodSync(target, 0o755);
  },
  update: ({ path, content }, root) => {
    replaceFile(pathWithParent(root, path), content, 0o755);
  },
  link: ({ path, target }, root) => {
    symlinkSync(target, pathWithParent(root, path), "dir");
  },
} satisfies Partial<Executors>;
