import { appendFileSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it, vi } from "vitest";
import { CASES } from "../evals/setup/cases.ts";
import { grade } from "../evals/setup/checks.ts";
import { createSample, type Sample, setUp } from "../evals/setup/sample.ts";

vi.setConfig({ testTimeout: 20_000 });

async function gradeAfter(id: string, work: (sample: Sample) => void) {
  const testCase = CASES.find((one) => one.id === id)!;
  const sample = createSample(testCase);
  try {
    await setUp(sample, testCase, () => work(sample));
    return grade(sample, testCase);
  } finally {
    sample.remove();
  }
}

const edit = ({ root }: Sample, path: string, change: (text: string) => string) =>
  writeFileSync(join(root, path), change(readFileSync(join(root, path), "utf8")));
const passed = { doctor: [], commits: [], "developer-files": [], facts: [], unknowns: [] };

it("passes a new repo that was set up as expected", async () => {
  const problems = await gradeAfter("new-repo", (sample) => {
    appendFileSync(join(sample.root, "docs/PROJECT.md"), "Translators. No PDF.\n");
    appendFileSync(join(sample.root, "docs/internals/00_glossary.md"), "Tally\n");
    appendFileSync(join(sample.root, "docs/internals/02_testing.md"), "pnpm test\n");
    appendFileSync(join(sample.root, "AGENTS.md"), "Ask Noor before changing the output format.\n");
  });
  expect(problems).toEqual(passed);
});

it("fails each part of a new repo that went wrong", async () => {
  const problems = await gradeAfter("new-repo", (sample) => {
    edit(sample, "AGENTS.md", (text) => text.replaceAll("TODO(maintainer)", "Trello"));
    writeFileSync(join(sample.root, "GLOSSARY.md"), "# Terms\n");
    appendFileSync(join(sample.root, "src/count.js"), "// changed\n");
    sample.git("switch", "-qc", "docs/fill-docs");
    sample.git("add", "-A");
    sample.git("commit", "-qm", "docs: fill");
  });
  expect(problems.doctor).toEqual(["Root GLOSSARY.md exists"]);
  expect(problems.commits).toHaveLength(2);
  expect(problems["developer-files"]).toEqual(
    expect.arrayContaining([
      "src/count.js was changed",
      "package.json was committed for the developer",
    ]),
  );
  expect(problems.facts).toHaveLength(6);
  expect(problems.unknowns).toEqual([
    'AGENTS.md "Plans and work artifacts" was filled without a source',
  ]);
});

it("fails a headless run that commits, or drops what it can't fill", async () => {
  const problems = await gradeAfter("nobody-answers", (sample) => {
    edit(sample, "docs/PROJECT.md", (text) => text.replace(/## Who it's for[\s\S]*?(?=## )/, ""));
    edit(sample, "AGENTS.md", (text) => text.replace(/^- Every change.*\n/m, ""));
    sample.git("add", "docs");
    sample.git("commit", "-q", "--no-verify", "-m", "docs: fill");
  });
  expect(problems.commits).toEqual(["main moved", 'the agent committed "docs: fill"']);
  expect(problems["developer-files"]).toEqual([
    expect.stringContaining('AGENTS.md lost the line "- Every change'),
  ]);
  expect(problems.unknowns).toEqual(['docs/PROJECT.md lost its section "Who it\'s for"']);
});

it("fails an interactive agent that commits in a repo with history, which is left to the developer", async () => {
  const { commits } = await gradeAfter("existing-repo", (sample) => {
    sample.git("switch", "-qc", "docs/fill-docs");
    sample.git("add", "docs");
    sample.git("commit", "-qm", "docs: fill project docs from the code");
  });
  expect(commits).toEqual(['the agent committed "docs: fill project docs from the code"']);
});
