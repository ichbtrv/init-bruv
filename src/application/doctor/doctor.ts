import { join } from "node:path";
import { prose } from "../../../templates/hooks/check-docs.mjs";
import { loadConfig, projectLayer } from "../../domain/config/config.ts";
import { readConfigFiles } from "../../infrastructure/filesystem/config-files.ts";
import { markdownDocs, readText } from "../../infrastructure/filesystem/project-files.ts";
import { skillDocs } from "../../infrastructure/filesystem/skill-files.ts";
import { isGitRepoAt, projectFiles } from "../../infrastructure/git/git.ts";
import { readDefaultHooks, readHooksPath } from "../../infrastructure/git/hooks.ts";
import { referenceNotes } from "../references/references.ts";
import { skillNotes } from "../skills/skills.ts";
import { driftNotes } from "./drift.ts";
import {
  type Check,
  checkArchitectureRules,
  checkConfig,
  checkDocsMap,
  checkFiles,
  checkHooks,
  checkHooksPath,
  checkLinks,
  checkRegressions,
  checkRootGlossary,
  checkWorkflows,
} from "./checks.ts";
import {
  ciNotes,
  docsNotes,
  prTitleNotes,
  prepareNotes,
  projectPathNotes,
  secretNotes,
  unusedHooksNotes,
} from "./notes.ts";

/** `todos` is undefined when the docs weren't read. */
export type DoctorReport = { checks: Check[]; todos: number | undefined; notes: string[] };

export function doctor(root: string, env: NodeJS.ProcessEnv = process.env): DoctorReport {
  if (!isGitRepoAt(root)) {
    return {
      checks: [{ ok: false, label: "Not a git repository", fix: "init-bruv init --git-init" }],
      todos: undefined,
      notes: [],
    };
  }
  const docs = markdownDocs(root).map((file) => ({ file, text: readText(join(root, file)) }));
  const files = readConfigFiles(root, env);
  const { config, errors } = loadConfig(files);
  const hooks = { hooksPath: readHooksPath(root), defaultHooks: readDefaultHooks(root) };
  return {
    checks: [
      checkFiles(root),
      checkHooksPath(root, hooks),
      checkHooks(root, files),
      checkLinks(root, docs),
      checkDocsMap(root),
      ...checkArchitectureRules(root),
      ...checkRegressions(root),
      ...checkWorkflows(root),
      checkRootGlossary(root),
      checkConfig(errors),
    ],
    todos: docs.reduce((n, { text }) => n + countTodos(text), 0),
    notes: [
      ...referenceNotes(root, config, env),
      ...projectPathNotes(files),
      ...skillNotes(root, projectLayer(files).skills),
      ...secretNotes(root, env),
      ...docsNotes(root, docs),
      ...driftNotes(root, { docs, skills: skillDocs(root), files: projectFiles(root) }, env),
      ...ciNotes(root),
      ...prTitleNotes(root),
      ...unusedHooksNotes(hooks),
      ...prepareNotes(root, hooks),
    ],
  };
}

export function countTodos(markdown: string) {
  return prose(markdown).match(/TODO\(maintainer\)/g)?.length ?? 0;
}

export function runDoctor(root: string, env: NodeJS.ProcessEnv = process.env) {
  const report = doctor(root, env);
  return { ok: report.checks.every(({ ok }) => ok), text: formatDoctor(report) };
}

export function formatDoctor({ checks, todos, notes }: DoctorReport) {
  const lines = checks.flatMap((c) => [
    `${c.ok ? "✓" : "✗"} ${c.label}`,
    ...(c.details ?? []).map((d) => `    ${d}`),
    ...(c.fix ? [`    fix: ${c.fix}`] : []),
  ]);
  lines.push(...notes.map((note) => `ℹ ${note}`));
  if (todos !== undefined)
    lines.push(`ℹ ${todos} TODO(maintainer) item(s) left in AGENTS.md, README.md and docs/`);
  return lines.join("\n");
}
