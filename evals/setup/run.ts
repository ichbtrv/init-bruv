import { spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { doctor, formatDoctor } from "../../src/application/doctor/doctor.ts";
import { gitIsolation } from "../../test/git-env.ts";
import { type Case, CASES } from "./cases.ts";
import { grade } from "./checks.ts";
import { runClaude } from "./claude.ts";
import { createSample, setUp } from "./sample.ts";

const RUNS = fileURLToPath(new URL("../runs/", import.meta.url));
const SELF = fileURLToPath(import.meta.url);

type Result = { problems: Record<string, string[]>; model: string; costUsd: number };

const { values } = parseArgs({
  options: {
    case: { type: "string" },
    samples: { type: "string", default: "3" },
    "sample-dir": { type: "string" },
  },
});
const cases = CASES.filter(({ id }) => !values.case || values.case.split(",").includes(id));
const samples = Number(values.samples);
if (cases.length !== (values.case?.split(",").length ?? CASES.length))
  fail(`--case takes any of: ${CASES.map(({ id }) => id).join(", ")}`);
if (!Number.isInteger(samples) || samples < 1)
  fail(`--samples takes a whole number from 1, but got: ${values.samples}`);

if (values["sample-dir"]) await runSample(cases[0]!, values["sample-dir"]);
else await runAll();

async function runSample(testCase: Case, dir: string) {
  const sample = createSample(testCase);
  const save = (name: string, text: string) => writeFileSync(join(dir, name), text);
  try {
    let model = "";
    let costUsd = 0;
    await setUp(sample, testCase, (prompt) => {
      const turn = runClaude(sample.root, prompt);
      ({ model, costUsd } = turn);
      save("transcript.jsonl", turn.transcript);
    });
    const problems = grade(sample, testCase);
    save("doctor.txt", `${formatDoctor(doctor(sample.root))}\n`);
    save(
      "git.txt",
      `${sample.git("log", "--all", "--stat", "--format=%h %D%n%B")}\n\n${sample.git("status", "--short", "--branch")}\n`,
    );
    sample.git("add", "--all", "--intent-to-add");
    // Against the empty tree, so the docs can be read whole in a repo without an earlier commit.
    save(
      "docs.patch",
      `${sample.git("diff", sample.base ?? "4b825dc642cb6eb9a060e54bf8d69288fbee4904", "--", "*.md", ":!.agents", ":!.claude")}\n`,
    );
    save(
      "result.json",
      `${JSON.stringify({ problems, model, costUsd } satisfies Result, null, 2)}\n`,
    );
  } finally {
    sample.remove();
  }
}

/** Runs each sample in a process of its own, one of each case at a time. */
async function runAll() {
  const out = join(RUNS, new Date().toISOString().slice(0, 19).replaceAll(":", "-"));
  const configHome = mkdtempSync(join(tmpdir(), "init-bruv-eval-config-"));
  const lines: string[] = [];
  let costUsd = 0;
  const models = new Set<string>();
  try {
    for (let n = 1; n <= samples; n++) {
      await Promise.all(
        cases.map(async ({ id }) => {
          const dir = join(out, `${id}-${n}`);
          mkdirSync(dir, { recursive: true });
          const error = await runChild(["--case", id, "--sample-dir", dir], sampleEnv(configHome));
          const result: Result | undefined =
            error === undefined
              ? JSON.parse(readFileSync(join(dir, "result.json"), "utf8"))
              : undefined;
          costUsd += result?.costUsd ?? 0;
          if (result) models.add(result.model);
          const problems = result
            ? Object.entries(result.problems).flatMap(([check, found]) =>
                found.map((problem) => `  ${check}: ${problem}`),
              )
            : [`  ${error}`];
          const line = [
            `${!result ? "BROKE" : problems.length ? "FAIL" : "ok"} ${id}-${n}`,
            ...problems,
          ].join("\n");
          lines.push(line);
          console.log(line);
        }),
      );
    }
  } finally {
    rmSync(configHome, { recursive: true, force: true });
  }
  const passed = lines.filter((line) => line.startsWith("ok")).length;
  const total = `${passed} of ${lines.length} passed. Model: ${[...models].join(", ") || "none"}. Cost: $${costUsd.toFixed(2)}.`;
  writeFileSync(join(out, "summary.txt"), `${[...lines.sort(), "", total].join("\n")}\n`);
  console.log(`\n${total} Saved in ${relative(process.cwd(), out)}/`);
  process.exitCode = passed === lines.length ? 0 : 1;
}

/** What the child printed when it failed, or undefined when it graded its sample. */
function runChild(args: string[], env: NodeJS.ProcessEnv) {
  const child = spawn(process.execPath, [SELF, ...args], {
    env,
    stdio: ["ignore", "ignore", "pipe"],
  });
  let stderr = "";
  child.stderr.setEncoding("utf8").on("data", (chunk) => (stderr += chunk));
  return new Promise<string | undefined>((resolve, reject) => {
    child.on("error", reject);
    child.on("close", (code) =>
      resolve(
        code === 0
          ? undefined
          : (stderr.match(/^\w*Error: .*/m)?.[0] ?? (stderr.trim() || `exited with ${code}`)),
      ),
    );
  });
}

/** No git config, Claude Code session or user config of the maintainer's. */
function sampleEnv(configHome: string) {
  const env: NodeJS.ProcessEnv = { ...process.env, ...gitIsolation, XDG_CONFIG_HOME: configHome };
  for (const name of Object.keys(env)) {
    if (
      /^(CLAUDECODE|CLAUDE_PID|CLAUDE_EFFORT)$|^CLAUDE_CODE_(ENTRYPOINT|SESSION_|CHILD_|MESSAGING_|STARTER_)/.test(
        name,
      )
    )
      delete env[name];
  }
  return env;
}

function fail(message: string): never {
  console.error(message);
  process.exit(2);
}
