#!/usr/bin/env node
/**
 * Makes a GitHub Release from the conventional commits since the last vX.Y.Z tag.
 *
 *   node .github/scripts/release.mjs [--bump auto|patch|minor|major] [--dry-run]
 *
 * With `auto`, a breaking change is a major release, a `feat` a minor one, and
 * a `fix`, `perf` or `revert` a patch. git's own `Revert "…"` is a revert, and
 * `Reapply "…"` counts as the commit it brings back. The first release is
 * v0.1.0. The version lives only in the tag, so no file changes. --dry-run prints
 * the version and notes and creates nothing; without it, `gh` has to be logged in.
 */
import { execFileSync } from "node:child_process";
import { realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

const BUMPS = ["patch", "minor", "major"];
const SECTIONS = [
  { type: "feat", title: "Features", bump: "minor" },
  { type: "fix", title: "Bug Fixes", bump: "patch" },
  { type: "perf", title: "Performance", bump: "patch" },
  { type: "revert", title: "Reverts", bump: "patch" },
];

export function parseCommit({ hash, subject, body }) {
  // Before 2.43, git wrote Reapply "…" as Revert "Revert "…"".
  const reapplied = subject.match(/^Reapply "(.+)"(.*)$/) ?? subject.match(/^Revert "Revert "(.+)"(.*)"(.*)$/);
  if (reapplied) return parseCommit({ hash, subject: reapplied.slice(1).join(""), body });
  const match = subject.replace(/^Revert (?=")/, "revert: ").match(/^([a-z]+)(?:\(([^()]+)\))?(!)?: (.+)$/);
  const [, type, scope, mark, text = subject] = match ?? [];
  return { hash, type, scope, text, breaking: Boolean(mark) || /^BREAKING[ -]CHANGE: /m.test(body) };
}

/** The bump the commits ask for, or undefined when none of them needs a release. */
export function bumpFor(commits) {
  if (commits.some(({ breaking }) => breaking)) return "major";
  const bumps = SECTIONS.filter(({ type }) => commits.some((commit) => commit.type === type)).map(({ bump }) => bump);
  return BUMPS.findLast((bump) => bumps.includes(bump));
}

export function nextVersion(last, bump) {
  const [major, minor, patch] = last.slice(1).split(".").map(Number);
  if (bump === "major") return `v${major + 1}.0.0`;
  if (bump === "minor") return `v${major}.${minor + 1}.0`;
  return `v${major}.${minor}.${patch + 1}`;
}

/** The highest vX.Y.Z tag. Any other tag, such as a prerelease, is not a release. */
export function latestVersion(tags) {
  const numbers = (tag) => tag.slice(1).split(".").map(Number);
  return tags
    .filter((tag) => /^v\d+\.\d+\.\d+$/.test(tag))
    .sort((a, b) => numbers(a).map((n, i) => n - numbers(b)[i]).find(Boolean) ?? 0)
    .at(-1);
}

export function releaseNotes(commits) {
  const listed = [
    { title: "Breaking Changes", commits: commits.filter(({ breaking }) => breaking) },
    ...SECTIONS.map(({ type, title }) => ({ title, commits: commits.filter((commit) => commit.type === type && !commit.breaking) })),
  ].filter((section) => section.commits.length);
  const sections = listed.length ? listed : [{ title: "Other Changes", commits }];
  return sections.map((section) => `## ${section.title}\n\n${section.commits.map(noteLine).join("\n")}`).join("\n\n");
}

function noteLine({ hash, scope, text }) {
  // GitHub would notify whoever has the name after an @.
  const safe = text.replace(/@(?=\w)/g, "@<!-- -->");
  return `- ${scope ? `**${scope}:** ` : ""}${safe} (${hash})`;
}

export function planRelease({ tags, commits, bump }) {
  const last = latestVersion(tags);
  if (!last) return { version: nextVersion("v0.0.0", bump === "auto" ? "minor" : bump), notes: "First release." };
  if (!commits.length) return { problem: `There are no commits since ${last}.` };
  const chosen = bump === "auto" ? bumpFor(commits) : bump;
  if (!chosen) return { problem: `No feature, fix or breaking change since ${last}. To release anyway, choose the bump yourself.` };
  return { version: nextVersion(last, chosen), notes: releaseNotes(commits) };
}

const git = (...args) => execFileSync("git", args, { encoding: "utf8", maxBuffer: Infinity }).trim();

function readCommits(since) {
  const log = git("log", "--no-merges", "--format=%h%x1f%s%x1f%b%x1e", `${since}..HEAD`);
  return log
    .split("\x1e")
    .filter((entry) => entry.trim())
    .map((entry) => {
      const [hash, subject, body] = entry.trim().split("\x1f");
      return parseCommit({ hash, subject, body });
    });
}

function main(args) {
  const { values } = parseArgs({ args, options: { bump: { type: "string", default: "auto" }, "dry-run": { type: "boolean", default: false } } });
  if (values.bump !== "auto" && !BUMPS.includes(values.bump)) throw new Error(`--bump takes one of: auto, ${BUMPS.join(", ")}`);

  const tags = git("tag", "--merged", "HEAD").split("\n");
  const last = latestVersion(tags);
  const { version, notes, problem } = planRelease({ tags, commits: last ? readCommits(last) : [], bump: values.bump });
  if (problem) throw new Error(problem);

  console.log(`${version}\n\n${notes}`);
  if (values["dry-run"]) return;
  const target = git("rev-parse", "HEAD");
  execFileSync("gh", ["release", "create", version, "--target", target, "--title", version, "--notes-file", "-"], { input: notes, stdio: ["pipe", "inherit", "inherit"] });
}

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) {
  try {
    main(process.argv.slice(2));
  } catch (error) {
    console.error(`release: ${error instanceof Error ? error.message : error}`);
    process.exitCode = 1;
  }
}
