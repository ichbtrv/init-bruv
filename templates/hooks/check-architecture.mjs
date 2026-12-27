#!/usr/bin/env node
// managed by init-bruv v{{version}} — do not edit
/**
 * Mechanical enforcement of the architecture rules in `docs/architecture-rules`.
 *
 * Rules written only in prose drift. Each one here is checked, and carries the
 * reason it exists, so whoever breaks it can correct the code without asking.
 * The rules are yours; this script only knows the kinds:
 *
 *   no-import <files> <targets> <reason>
 *       Files must not import the targets. An import is matched by the file it
 *       leads to, through aliases and workspaces, or by package name. Type-only
 *       imports count.
 *   no-path <path> <reason>
 *       The path must not exist, such as a folder that was replaced.
 *   no-symlink <path> <reason>
 *       The path must not be a symlink.
 *
 * `docs/architecture-baseline` counts the breaks that were there when a rule was
 * adopted. A count may shrink, never grow.
 *
 *   node .githooks/check-architecture.mjs                      staged files
 *   node .githooks/check-architecture.mjs --all                every tracked file
 *   node .githooks/check-architecture.mjs --update-baseline    record what is in the working copy now
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { posix } from "node:path";
import { createResolver, importsOf, isManifest, isSource } from "./check-imports.mjs";
import {
  git,
  gitTree,
  globToRegExp,
  hasCommits,
  isMerging,
  parseAll,
  plural,
  report,
  runCheck,
  tryGit,
} from "./check-lib.mjs";

const NAME = "check-architecture";
const RULES = "docs/architecture-rules";
const BASELINE = "docs/architecture-baseline";
const UPDATE = "node .githooks/check-architecture.mjs --update-baseline";
const HELP = `Each rule in ${RULES} protects a decision, and its reason is shown above. Change the code to follow
the rule. If the rule itself is wrong, ask the developer before you change it. The counts in
${BASELINE} may shrink, never grow. After fixing a known break, run and stage:
  ${UPDATE}`;
/** Each kind of rule, with how many globs it takes. */
const KINDS = { "no-import": 2, "no-path": 1, "no-symlink": 1 };

const isTsconfig = (file) => /^[jt]sconfig.*\.json$/.test(posix.basename(file));
const isInput = (file) =>
  file === RULES || file === BASELINE || isTsconfig(file) || isManifest(file);

/** `a,b,!c` matches what a or b matches, except what c does. */
function matcher(list) {
  const globs = list.split(",").filter(Boolean);
  const compile = (some) => some.map(globToRegExp);
  const included = compile(globs.filter((glob) => !glob.startsWith("!")));
  const excluded = compile(
    globs.filter((glob) => glob.startsWith("!")).map((glob) => glob.slice(1)),
  );
  return (path) => included.some((re) => re.test(path)) && !excluded.some((re) => re.test(path));
}

export function parseRules(text) {
  const rules = [];
  const errors = [];
  text.split("\n").forEach((raw, i) => {
    const line = raw.trim();
    if (!line || line.startsWith("#")) return;
    const [kind, ...words] = line.split(/\s+/);
    const count = Object.hasOwn(KINDS, kind) ? KINDS[kind] : undefined;
    if (count === undefined)
      return errors.push(
        `${RULES}:${i + 1}: unknown rule '${kind}'. Rules are: ${Object.keys(KINDS).join(", ")}`,
      );
    const globs = words.slice(0, count);
    const reason = words.slice(count).join(" ");
    if (globs.length < count || !reason)
      return errors.push(
        `${RULES}:${i + 1}: expected '${kind} ${count === 2 ? "<files> <what they must not import>" : "<path>"} <reason>'`,
      );
    rules.push({
      line: i + 1,
      kind,
      globs,
      reason,
      key: [kind, ...globs].join(" "),
      matches: globs.map(matcher),
    });
  });
  return { rules, errors };
}

function checkPaths(tree, rules, file) {
  const folders = file.split("/").map((_, i, parts) => parts.slice(0, i + 1).join("/"));
  const violations = [];
  for (const rule of rules) {
    const [matches] = rule.matches;
    if (rule.kind === "no-path" && folders.some(matches)) {
      violations.push({ rule, file, message: "must not exist" });
    }
    if (rule.kind === "no-symlink" && tree.symlinks.has(file) && matches(file)) {
      violations.push({ rule, file, message: "must not be a symlink" });
    }
  }
  return violations;
}

function checkImports(tree, rules, file, resolve) {
  // Files inside what a rule keeps out may import each other.
  const applying = rules.filter(
    ({ kind, matches: [from, to] }) => kind === "no-import" && from(file) && !to(file),
  );
  if (!applying.length || !isSource(file) || tree.symlinks.has(file)) return [];
  return importsOf(tree.read(file)).flatMap(({ path, line }) => {
    const targets = resolve(file, path);
    return applying
      .filter(({ matches: [, to] }) => targets.some(to))
      .map((rule) => ({ rule, file, line, message: `imports ${targets[0]}` }));
  });
}

/** Every place that breaks a rule. `tree` is `{ files, symlinks, read }`, and only `files` are looked at. */
export function findViolations(tree, rules, files) {
  const resolve = createResolver(tree);
  return files.flatMap((file) => [
    ...checkPaths(tree, rules, file),
    ...checkImports(tree, rules, file, resolve),
  ]);
}

const entryKey = (ruleKey, file) => `${ruleKey} ${file}`;

/** Baseline lines are `<count> <rule> <file>`. */
function parseBaseline(text) {
  const entries = new Map();
  text.split("\n").forEach((raw, i) => {
    const line = raw.trim();
    if (!line || line.startsWith("#")) return;
    const [count, kind, ...words] = line.split(" ");
    const globs = Object.hasOwn(KINDS, kind) ? KINDS[kind] : 0;
    if (!/^[1-9]\d*$/.test(count) || !globs || words.length <= globs)
      throw new Error(`${BASELINE}:${i + 1} isn't '<count> <rule> <file>'. Run ${UPDATE}`);
    const rule = [kind, ...words.slice(0, globs)].join(" ");
    const file = words.slice(globs).join(" ");
    entries.set(entryKey(rule, file), { rule, file, count: Number(count) });
  });
  return entries;
}

function group(violations) {
  const groups = new Map();
  for (const violation of violations) {
    const key = entryKey(violation.rule.key, violation.file);
    groups.set(key, [...(groups.get(key) ?? []), violation]);
  }
  return groups;
}

/**
 * Compares the violations with the counts the baseline allows. `isChecked` says
 * whether a file was looked at, so an entry for any other file isn't stale.
 */
export function diffBaseline(violations, baseline, isChecked) {
  const found = group(violations);
  const grown = [...found].flatMap(([key, broken]) => {
    const allowed = baseline.get(key)?.count ?? 0;
    if (broken.length <= allowed) return [];
    const known = allowed ? ` (baseline: ${allowed}, now: ${broken.length})` : "";
    return broken.map(({ rule, file, line, message }) => ({
      file,
      line,
      issue: `${message}: ${rule.reason} (${RULES}:${rule.line})${known}`,
    }));
  });
  const shrunk = [...baseline].flatMap(([key, { rule, file, count }]) => {
    const now = found.get(key)?.length ?? 0;
    if (!isChecked(file) || now >= count) return [];
    return [
      {
        file,
        issue: `breaks '${rule}' ${plural(now, "time")}, fewer than its baseline (${count}). Good: update ${BASELINE} to lock it in`,
      },
    ];
  });
  return [...grown, ...shrunk];
}

function check(all) {
  const staged = all
    ? []
    : git(["diff", "--cached", "--name-only", "--no-renames", "-z"])
        .toString()
        .split("\0")
        .filter(Boolean);
  // Changing a rule, an alias or a package name can break a rule in a file that isn't staged.
  const everything = all || staged.some(isInput);
  const stagedSet = new Set(staged);
  const isChecked = (file) => everything || stagedSet.has(file);
  const tree = gitTree((file) => isInput(file) || (isSource(file) && isChecked(file)));
  const { rules, errors } = parseRules(tree.read(RULES));
  if (errors.length) throw new Error(errors.join("\n"));
  const files = [...tree.files].filter(isChecked);
  const baseline = parseBaseline(tree.read(BASELINE));
  const failures = diffBaseline(findViolations(tree, rules, files), baseline, isChecked);
  return { failures, checkedCount: files.length, ruleCount: rules.length };
}

const sumByRule = (entries) => {
  const totals = new Map();
  for (const { rule, count } of entries) totals.set(rule, (totals.get(rule) ?? 0) + count);
  return totals;
};

function updateBaseline() {
  const list = (...args) =>
    git(["ls-files", "-z", ...args])
      .toString()
      .split("\0")
      .filter(Boolean);
  const files = [...new Set(list("--cached", "--others", "--exclude-standard"))].filter((file) =>
    existsSync(file),
  );
  const symlinks = gitTree(() => false).symlinks;
  const tree = {
    files: new Set(files),
    symlinks,
    read: (file) => (existsSync(file) ? readFileSync(file, "utf8") : ""),
  };
  const { rules, errors } = parseRules(tree.read(RULES));
  if (errors.length) throw new Error(errors.join("\n"));
  const entries = [...group(findViolations(tree, rules, files)).values()].map((all) => ({
    rule: all[0].rule.key,
    file: all[0].file,
    count: all.length,
  }));

  const committed = (path) => (hasCommits() && tryGit(["show", `HEAD:${path}`])) || "";
  const knownRules = new Set(parseRules(committed(RULES)).rules.map(({ key }) => key));
  const before = sumByRule(parseBaseline(committed(BASELINE)).values());
  const grown = [...sumByRule(entries)].filter(
    ([rule, count]) => knownRules.has(rule) && count > (before.get(rule) ?? 0),
  );
  if (grown.length) {
    for (const [rule, count] of grown)
      console.error(
        `[${NAME}] '${rule}' is broken ${plural(count, "time")}, up from ${before.get(rule) ?? 0}. Fix the new ones; the baseline can only shrink`,
      );
    return 1;
  }
  const lines = entries.map(({ rule, file, count }) => `${count} ${rule} ${file}`).sort();
  const header = `# Known breaks of ${RULES}, as <count> <rule> <file>. This list can only shrink.\n# Update it with: ${UPDATE}\n`;
  if (lines.length || existsSync(BASELINE))
    writeFileSync(BASELINE, `${header}${lines.map((line) => `${line}\n`).join("")}`);
  console.log(
    lines.length
      ? `Recorded ${lines.length} entries in ${BASELINE}. Stage it with your change.`
      : "No known breaks left to record.",
  );
  return 0;
}

function main(argv) {
  if (argv.length === 1 && argv[0] === "--update-baseline") return updateBaseline();
  const all = parseAll(NAME, argv);
  if (!all && isMerging()) return 0;
  const { failures, checkedCount, ruleCount } = check(all);
  return report(NAME, failures, {
    ok: all && `${plural(checkedCount, "file")} follow ${plural(ruleCount, "rule")}.`,
    help: HELP,
  });
}

await runCheck(NAME, import.meta.url, main);
