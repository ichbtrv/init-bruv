import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { doctor } from "../../src/application/doctor/doctor.ts";
import { INIT_COMMIT_MESSAGE } from "../../src/domain/rules/rules.ts";
import type { Case } from "./cases.ts";
import { fixtureDir, type Sample } from "./sample.ts";

/** Everything wrong with the finished setup, by check. A check without problems passed. */
export function grade(sample: Sample, testCase: Case): Record<string, string[]> {
  return {
    doctor: doctor(sample.root)
      .checks.filter(({ ok }) => !ok)
      .map(({ label, details = [] }) => [label, ...details].join(": ")),
    commits: commitProblems(sample),
    "developer-files": developerFileProblems(sample, testCase),
    facts: factProblems(sample, testCase),
    unknowns: unknownProblems(sample, testCase),
  };
}

function commitProblems({ git, base }: Sample) {
  const lines = (...args: string[]) =>
    git(...args)
      .split("\n")
      .filter(Boolean);
  if (base === undefined) {
    const branches = lines("for-each-ref", "--format=%(refname:short)", "refs/heads");
    const titles = lines("log", "--all", "--format=%s");
    return [
      ...(branches.join() === "main"
        ? []
        : [`the branches are ${branches.join(", ") || "none"}, not just main`]),
      ...(titles.length === 1 && titles[0] === INIT_COMMIT_MESSAGE
        ? []
        : [`expected one commit "${INIT_COMMIT_MESSAGE}", got: ${titles.join("; ") || "none"}`]),
    ];
  }
  const titles = lines("log", "--all", `^${base}`, "--format=%s");
  const moved = git("rev-parse", "main") === base ? [] : ["main moved"];
  return [...moved, ...titles.map((title) => `the agent committed "${title}"`)];
}

function developerFileProblems({ root, git, base }: Sample, { fixture }: Case) {
  const dir = fixtureDir(fixture);
  const files = readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => join(entry.parentPath, entry.name).slice(dir.length));
  const isDoc = (path: string) => path.endsWith(".md");
  const changed = files.flatMap((path) => {
    const before = readFileSync(join(dir, path), "utf8");
    const after = read(root, path);
    if (after === undefined) return [`${path} is gone`];
    if (!isDoc(path)) return after === before ? [] : [`${path} was changed`];
    // The skill has the agent write the README. It may add to the developer's other docs, but not take anything out.
    if (path === "README.md") return [];
    return before
      .split("\n")
      .filter((line) => !after.includes(line))
      .map((line) => `${path} lost the line "${line}"`);
  });
  if (base !== undefined) return changed;
  const committed = git("log", "--all", "--name-only", "--format=").split("\n");
  return [
    ...changed,
    ...files
      .filter((path) => !isDoc(path) && committed.includes(path))
      .map((path) => `${path} was committed for the developer`),
  ];
}

function factProblems({ root }: Sample, { facts }: Case) {
  const all = [
    "AGENTS.md",
    "README.md",
    ...readdirSync(join(root, "docs"), { recursive: true, encoding: "utf8" })
      .filter((path) => path.endsWith(".md"))
      .map((path) => join("docs", path)),
  ];
  return facts
    .filter(
      ({ file, pattern }) =>
        !(file ? [file] : all).some((path) => pattern.test(read(root, path) ?? "")),
    )
    .map(({ file, pattern }) => `${file ?? "no doc"} ${file ? "doesn't say" : "says"} ${pattern}`);
}

function unknownProblems({ root }: Sample, { unknowns }: Case) {
  return unknowns.flatMap(({ file, heading }) => {
    const section = (read(root, file) ?? "")
      .split(/^#+ /m)
      .find((part) => part.split("\n")[0]?.trim() === heading);
    if (section === undefined) return [`${file} lost its section "${heading}"`];
    return section.includes("TODO(maintainer)")
      ? []
      : [`${file} "${heading}" was filled without a source`];
  });
}

const read = (root: string, path: string) =>
  existsSync(join(root, path)) ? readFileSync(join(root, path), "utf8") : undefined;
