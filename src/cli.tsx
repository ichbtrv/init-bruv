#!/usr/bin/env node
import { render } from "ink";
import meow from "meow";
import { runDoctor } from "./application/doctor/doctor.ts";
import { referenceStatuses, syncReferences } from "./application/references/references.ts";
import {
  createUserConfig,
  readConfig,
  readConfigSources,
  saveConfig,
} from "./application/setup/config.ts";
import { readPlanJson, readSetup, runSetup, type Setup } from "./application/setup/lifecycle.ts";
import { findRoot } from "./application/setup/project.ts";
import {
  listSkills,
  loadRequestedSkill,
  previewSkill,
  removeSkill,
} from "./application/skills/skills.ts";
import {
  effective,
  formatValue,
  type OptionKey,
  OPTIONS,
  parseOption,
  referenceLabel,
  setOption,
  SETTINGS,
} from "./domain/config/config-edit.ts";
import { formatConfigError, mergeConfigs } from "./domain/config/config.ts";
import type { Answers } from "./domain/planning/plan.ts";
import { SETUP_BRANCH } from "./domain/rules/rules.ts";
import { App } from "./ui/App.tsx";

const cli = meow(
  `
  Usage
    $ init-bruv          Open the menu (same as init without a terminal, or with any init option)
    $ init-bruv init     Set up AGENTS.md, docs/, and git hooks (safe to re-run)
    $ init-bruv doctor   Check what is missing or out of date (read-only)
    $ init-bruv refs     Sync configured references into .references/<name>
    $ init-bruv skills   List the agent skills this project has and could add
    $ init-bruv skills add <name, folder or git URL>
    $ init-bruv skills remove <name>
    $ init-bruv config   Edit every config option (prints them without a terminal)
    $ init-bruv config set <key> <value>
    $ init-bruv config unset <key>
    $ init-bruv init-user-config   Create your user config, every key commented out, if you have none

  Options for init
    --name <name>               Project name (default: package.json name or folder name)
    --description <text>        One-sentence project description
    --protected <branch,...>    Branches you can't commit or push to (default: main,master)
    --docs-checks <check,...>   Docs checks for commits and CI, or none: frontmatter, size, links,
                                orphans, samples, budget (default: none)
    --architecture-checks       Enforce docs/architecture-rules at commit and in CI (default: no)
    --regression-tests          Check in CI that tests catch the bugs in regressions/ (needs Vitest;
                                default: no)
    --push-checks               Before each push, run the commands of --ci-commands and the checks that
                                otherwise run only in CI: orphans, samples, regression tests (default: no)
    --ci                        Write a GitHub Actions workflow that runs your commands and the checks
                                (default: no)
    --ci-commands <cmd,...>     What the workflow and the push checks run, or none (turns on --ci unless
                                push checks are on; default: the scripts found in the project)
    --releases                  Write a workflow, run by hand, that makes a versioned GitHub Release from
                                the commits (default: no)
    --github-files <file,...>   Files for .github/, or none: issue-templates, pr-template, pr-title,
                                pr-size, stale-issues (default: none)
    --skills <skill,...>        Agent skills to add, or none: pr-description, pr-simplify, pr-shepherd,
                                test-audit, technical-writing, or one named in config (default: none)
    --git-init                  Run git init if this isn't a git repository (default: yes on the
                                setup page, no with --yes)
    --github                    Create a private GitHub repo of the same name as origin (needs gh;
                                default: yes on the setup page, no with --yes)
    --fill <claude|codex>        After writing, run that agent to fill the TODO(maintainer) items with the
                                fill-docs skill (the setup page offers it when one is installed). In a repo
                                without commits, the first commit is made when it ends
    --context <text>            Anything else that agent should know about the project. Goes only into its
                                prompt, not into a file
    --commit                    Also commit the setup in a repo that already has commits, on the current
                                branch. Stops first if that branch is protected. A repo without commits
                                always gets its first commit
    --commit-branch             If the current branch is protected, commit on a new branch instead of
                                stopping: ${SETUP_BRANCH} (needs --commit)
    --commit-message <text>     Message of the commit init makes (needs --commit; default:
                                "chore: initialize agent docs and git rules")
    --yes                       No prompts; use defaults and flags
    --dry-run                   Print the plan and write nothing
    --json                      Print the plan of a run with --yes as JSON, and write nothing. Never prompts

  Options for skills add
    --ref <ref>                 Branch, tag or commit of the git repo
    --dir <folder>              The skill's folder in the git repo
    --dry-run                   Show every file and write nothing (also for remove)

  Options for config set and unset
    --project                   Change .init-bruv.yaml instead of your user config

  Config
    ~/.config/init-bruv/config.yaml   User defaults for every project
    .init-bruv.yaml                  Project defaults; flags override both

  Runs as if --yes was passed when stdin or stdout isn't a terminal, or CI is set.
`,
  {
    importMeta: import.meta,
    booleanDefault: undefined,
    allowUnknownFlags: false,
    flags: {
      name: { type: "string" },
      description: { type: "string" },
      protected: { type: "string" },
      docsChecks: { type: "string" },
      architectureChecks: { type: "boolean" },
      regressionTests: { type: "boolean" },
      pushChecks: { type: "boolean" },
      ci: { type: "boolean" },
      ciCommands: { type: "string" },
      releases: { type: "boolean" },
      githubFiles: { type: "string" },
      skills: { type: "string" },
      gitInit: { type: "boolean" },
      github: { type: "boolean" },
      fill: { type: "string" },
      context: { type: "string" },
      commit: { type: "boolean" },
      commitMessage: { type: "string" },
      commitBranch: { type: "boolean" },
      yes: { type: "boolean" },
      dryRun: { type: "boolean" },
      json: { type: "boolean" },
      project: { type: "boolean" },
      ref: { type: "string" },
      dir: { type: "string" },
    },
  },
);

const [command = "init", ...rest] = cli.input;
const COMMANDS = ["init", "doctor", "refs", "skills", "config", "init-user-config"];
if (!COMMANDS.includes(command))
  usageError(`Unknown command: ${command}. Commands: ${COMMANDS.join(", ")}.`);
if (rest.length && command !== "config" && command !== "skills")
  usageError(`${command} takes no arguments, but got: ${rest.join(" ")}`);
if (
  (cli.flags.ref !== undefined || cli.flags.dir !== undefined) &&
  (command !== "skills" || rest[0] !== "add")
)
  usageError("--ref and --dir only go with skills add.");
if (cli.flags.json && command !== "init") usageError("--json only goes with init.");

const root = findRoot(process.cwd());
const dryRun = cli.flags.dryRun ?? false;

if (command === "doctor") {
  const { ok, text } = runDoctor(root);
  console.log(text);
  process.exitCode = ok ? 0 : 1;
} else if (command === "refs") {
  refs(root);
} else if (command === "skills") {
  skills(root, rest);
} else if (command === "config") {
  await config(root, rest);
} else if (command === "init-user-config") {
  initUserConfig(root);
} else if (!cli.input.length && isInteractive() && !hasInitFlags()) {
  const chosen = await openApp("menu");
  if (chosen) await setUp(chosen.setup, chosen.answers);
} else {
  await init();
}

function isInteractive() {
  return Boolean(!cli.flags.yes && process.stdin.isTTY && process.stdout.isTTY && !process.env.CI);
}

function hasInitFlags() {
  const { dryRun: _, ...flags } = cli.flags;
  return Object.values(flags).some((value) => value !== undefined);
}

/** Resolves to the setup the developer confirmed, if any. */
async function openApp(start: "menu" | "config" | "setup") {
  const result: { chosen?: { setup: Setup; answers: Answers } } = {};
  const app = (
    <App
      root={root}
      start={start}
      dryRun={dryRun}
      colorDepth={process.stdout.getColorDepth()}
      readConfig={() => readConfigSources(root)}
      readRefStatus={(config) => referenceStatuses(root, config)}
      runDoctor={() => runDoctor(root).text}
      runRefs={() => syncReferences(root, { dryRun }).lines.join("\n")}
      loadSkill={(request) => loadRequestedSkill(root, request)}
      skillActions={{
        list: () => listSkills(root),
        preview: (request) => previewSkill(root, request, { cwd: root, dryRun }),
        remove: (name) => removeSkill(root, name, { dryRun }),
      }}
      readSetup={() => readSetup(root, cli.flags, { interactive: isInteractive() })}
      onSetup={(setup, answers) => (result.chosen = { setup, answers })}
    />
  );
  await render(app, { alternateScreen: true }).waitUntilExit();
  return result.chosen;
}

function initUserConfig(root: string) {
  try {
    const { path, exists } = createUserConfig(root, { dryRun });
    if (exists) return console.log(`${path} already exists, so it was left alone.`);
    console.log(dryRun ? `Dry run: ${path} would be created.` : `Created ${path}`);
  } catch (error) {
    fail(
      `Could not create the user config: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
}

async function config(root: string, [action, key, value, ...extra]: string[]) {
  if (action === undefined && isInteractive()) return void (await openApp("config"));
  const sources = readConfigSources(root);
  if (action === undefined) {
    const errors = [...sources.user.errors, ...sources.project.errors];
    const layers = { user: sources.user.layer, project: sources.project.layer };
    for (const option of [...OPTIONS, ...SETTINGS]) {
      const found = effective(option.key, layers);
      console.log(
        `${option.key}: ${found ? `${formatValue(found.value)} (${found.from})` : "not set"}`,
      );
    }
    for (const ref of mergeConfigs([layers.user, layers.project]).references)
      console.log(`reference ${ref.name}: ${referenceLabel(ref)}`);
    return errors.length ? fail(errors.map(formatConfigError).join("\n")) : undefined;
  }
  const values = action === "set" ? value !== undefined : value === undefined;
  if (!["set", "unset"].includes(action) || key === undefined || !values || extra.length)
    return fail("Usage: init-bruv config [set <key> <value> | unset <key>] [--project]");
  if (!isOption(key))
    return fail(
      `config ${action} takes one of: ${[...OPTIONS, ...SETTINGS].map((o) => o.key).join(", ")}. Edit references in the config file or the menu.`,
    );
  const parsed =
    action === "set"
      ? parseOption(key, value!, sources[cli.flags.project ? "project" : "user"].layer)
      : { value: undefined };
  if ("error" in parsed) return fail(parsed.error);
  if (action === "set" && parsed.value === undefined)
    return fail(`${key} needs a value. To clear it: init-bruv config unset ${key}`);
  const source = sources[cli.flags.project ? "project" : "user"];
  if (dryRun) return console.log(`Dry run: ${source.file} was not changed.`);
  try {
    saveConfig(source, setOption(source.layer, key, parsed.value));
  } catch (error) {
    return fail(error instanceof Error ? error.message : String(error));
  }
  console.log(`Saved ${source.file}`);
}

function isOption(key: string): key is OptionKey {
  return [...OPTIONS, ...SETTINGS].some((option) => option.key === key);
}

function skills(root: string, [action, target, ...extra]: string[]) {
  const { problem } = readConfig(root);
  if (problem) return fail(problem);
  if (action === undefined) {
    for (const { name, source, inProject } of listSkills(root))
      console.log(`${inProject ? "in project" : "available "}  ${name} (${source})`);
    return;
  }
  if (!["add", "remove"].includes(action) || target === undefined || extra.length)
    return fail(
      "Usage: init-bruv skills [add <name, folder or git URL> [--ref <ref>] [--dir <folder>] | remove <name>]",
    );
  try {
    if (action === "remove") return console.log(removeSkill(root, target, { dryRun }));
    const preview = previewSkill(
      root,
      { source: target, ref: cli.flags.ref ?? "", dir: cli.flags.dir ?? "" },
      { cwd: process.cwd(), dryRun },
    );
    if ("problem" in preview) return fail(preview.problem);
    console.log(preview.lines.join("\n"));
    console.log(`\n${preview.add()}`);
  } catch (error) {
    fail(error instanceof Error ? error.message : String(error));
  }
}

function refs(root: string) {
  const { lines, status } = syncReferences(root, { dryRun });
  if (status === "invalid") return fail(lines.join("\n"));
  console.log(lines.join("\n"));
  if (status === "failed") process.exitCode = 1;
}

async function init() {
  if (cli.flags.json) {
    const planned = readPlanJson(root, cli.flags);
    return "problem" in planned ? fail(planned.problem) : console.log(planned.json);
  }
  const setup = readSetup(root, cli.flags, { interactive: isInteractive() });
  if ("problem" in setup) return fail(setup.problem);
  if (isInteractive()) {
    const chosen = await openApp("setup");
    return chosen ? setUp(chosen.setup, chosen.answers) : fail("Cancelled. Nothing was written.");
  }
  await setUp(setup, setup.answers);
}

async function setUp({ state, config }: Setup, answers: Answers) {
  const { ok } = await runSetup({ state, config, answers, interactive: isInteractive(), dryRun });
  if (!ok) process.exitCode = 1;
}

function usageError(message: string): never {
  console.error(`${message}\nRun init-bruv --help for usage.`);
  process.exit(2);
}

function fail(message: string) {
  console.error(message);
  process.exitCode = 1;
}
