// managed by init-bruv v{{version}} — do not edit
/**
 * Applies one safety bug to every read of the file it breaks. check-safety.mjs
 * loads this with `--import` into Vitest, its workers and any Node process a
 * test starts. That covers code a test imports, because Vitest reads it from
 * disk, and files a test reads itself, such as a script or template.
 *
 * It leaves a marker when the file is read, which proves the bug was in play.
 */
import fs from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

function inject(bug) {
  const { readFile, readFileSync, appendFileSync } = fs;
  const { readFile: readFileAsync } = fs.promises;

  const isTarget = (file) =>
    (typeof file === "string" || file instanceof URL) &&
    resolve(file instanceof URL ? fileURLToPath(file) : file) === bug.path;
  const applyBug = (content) => {
    const text = content.toString();
    if (!text.includes(bug.find)) return content;
    appendFileSync(bug.marker, "applied\n");
    const broken = text.replace(bug.find, () => bug.replace);
    return typeof content === "string" ? broken : Buffer.from(broken);
  };

  fs.readFileSync = (file, ...rest) => {
    const content = readFileSync(file, ...rest);
    return isTarget(file) ? applyBug(content) : content;
  };
  fs.promises.readFile = async (file, ...rest) => {
    const content = await readFileAsync(file, ...rest);
    return isTarget(file) ? applyBug(content) : content;
  };
  fs.readFile = (file, ...rest) => {
    const callback = rest.pop();
    readFile(file, ...rest, (error, content) =>
      callback(error, !error && isTarget(file) ? applyBug(content) : content),
    );
  };
  syncBuiltinESMExports();
}

if (process.env.INIT_BRUV_SAFETY_BUG) inject(JSON.parse(process.env.INIT_BRUV_SAFETY_BUG));
