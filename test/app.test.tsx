import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { render } from "ink-testing-library";
import { expect, it, vi } from "vitest";
import { readConfigSources, saveConfig } from "../src/application/setup/config.ts";
import { formatConfigError, loadConfig } from "../src/domain/config/config.ts";
import { defaultAnswers } from "../src/domain/planning/inputs.ts";
import { readConfigFiles } from "../src/infrastructure/filesystem/config-files.ts";
import { readRepoState } from "../src/infrastructure/filesystem/repo-state.ts";
import { templates } from "../src/infrastructure/filesystem/templates.ts";
import { App } from "../src/ui/App.tsx";
import { tempDir } from "./helpers.ts";

const ENTER = "\r";
const DOWN = "\x1b[B";
const UP = "\x1b[A";
const ESC = "\x1b";
const tick = () => new Promise((r) => setImmediate(r));

async function open(dryRun = false) {
  const root = tempDir();
  const env = { XDG_CONFIG_HOME: root };
  const onSetup = vi.fn();
  const readSetup = () => {
    const { config, errors } = loadConfig(readConfigFiles(root, env));
    const state = readRepoState(root);
    return errors[0]
      ? { problem: formatConfigError(errors[0]) }
      : {
          state,
          config,
          answers: defaultAnswers(state, {}, true, config),
          sources: {},
          agents: [],
          templates,
        };
  };
  const runRefs = vi.fn(() => "added ink");
  const add = vi.fn(() => "Added.");
  const remove = vi.fn(() => ({ text: "Removed mine." }));
  const skillActions = {
    list: () => [
      { name: "test-audit", source: "built in", inProject: false },
      { name: "mine", source: "~/mine", inProject: true },
    ],
    preview: () => ({ lines: ["create .agents/skills/test-audit/SKILL.md"], add }),
    remove,
  };
  const app = render(
    <App
      root={root}
      start="menu"
      dryRun={dryRun}
      colorDepth={1}
      readConfig={() => readConfigSources(root, env)}
      saveConfig={saveConfig}
      readRefStatus={() => ({ ink: "missing" })}
      runDoctor={() => "✓ fine"}
      runRefs={runRefs}
      loadSkill={() => ({ problem: "" })}
      skillActions={skillActions}
      readSetup={readSetup}
      onSetup={onSetup}
    />,
  );
  await tick();
  const press = async (...keys: string[]) => {
    for (const key of keys) {
      app.stdin.write(key);
      await tick();
    }
  };
  return {
    root,
    onSetup,
    runRefs,
    add,
    remove,
    press,
    frame: () => app.lastFrame() ?? "",
    user: join(root, "init-bruv/config.yaml"),
    project: join(root, ".init-bruv.yaml"),
  };
}

it("sets up a project from the menu, and esc goes back there", async () => {
  const { press, onSetup, frame, project } = await open();
  await press(ENTER);
  expect(frame()).toContain("What will happen");
  await press(ESC);
  await vi.waitFor(() => expect(frame()).toContain("▸ Set up this project"));
  writeFileSync(project, "githb: true\n");
  await press(ENTER);
  await vi.waitFor(() => expect(frame()).toContain("githb"));
  writeFileSync(project, "name: from-config\n");
  await press(ENTER, ENTER);
  expect(frame()).toContain("from-config");
  await press(UP, ENTER, ENTER);
  expect(onSetup).toHaveBeenCalledWith(
    expect.anything(),
    expect.objectContaining({ name: "from-config" }),
  );
});

it("shows every option at once, and saves edits to the file they were made in", async () => {
  const { press, frame, user, project } = await open();
  await press(DOWN, ENTER);
  for (const label of ["Protected branches", "GitHub repo", "Agent for the docs"])
    expect(frame()).toContain(label);
  expect(frame()).toMatch(/Option 1–10 of \d+/);
  await press(UP);
  for (const label of ["Project name", "Description", "Manage references →"])
    expect(frame()).toContain(label);
  await press(DOWN);
  await press(ENTER, "main, dev", ENTER, DOWN, " ", " ");
  expect(frame()).toMatch(/GitHub repo +no +no {2}\(user\)/);
  await press("\t", " ");
  expect(frame()).toMatch(/GitHub repo +yes +yes {2}\(project\)/);
  expect(frame()).toContain("unsaved changes");
  await press("s");
  expect(readFileSync(user, "utf8")).toBe("protected: [main, dev]\ngithub: false\n");
  expect(readFileSync(project, "utf8")).toBe("github: true\n");
  expect(frame()).not.toContain("unsaved changes");
});

it("saves your defaults but not a project file that changed since it was opened", async () => {
  const { press, frame, user, project } = await open();
  await press(DOWN, ENTER, DOWN, " ", "\t", " ");
  writeFileSync(project, "name: theirs\n");
  await press("s");
  expect(readFileSync(user, "utf8")).toBe("github: true\n");
  expect(readFileSync(project, "utf8")).toBe("name: theirs\n");
  expect(frame()).toContain(".init-bruv.yaml changed");
  expect(frame()).toContain("○ Your defaults   ● This project*");
  await press("s");
  expect(readFileSync(project, "utf8")).toBe("name: theirs\n");
});

it("adds, saves, syncs and removes references on their own page", async () => {
  const { press, frame, user, project, runRefs } = await open();
  await press(DOWN, DOWN, ENTER);
  expect(frame()).toContain("▸ + Add a reference");
  await press(ENTER, "ink", DOWN, " ", DOWN, "https://x.dev/ink.git", ENTER);
  expect(frame()).toMatch(/ink +Your defaults +https:\/\/x\.dev\/ink\.git +missing/);

  await press("y");
  expect(frame()).toContain("Save and sync?");
  expect(runRefs).not.toHaveBeenCalled();
  await press("y");
  await vi.waitFor(() => expect(frame()).toContain("added ink"));
  expect(readFileSync(user, "utf8")).toBe(
    "references:\n  - name: ink\n    git: https://x.dev/ink.git\n",
  );

  // Moving it to the project file takes it out of the user file.
  await press(ENTER, ENTER, UP, " ", ENTER, "s");
  expect(readFileSync(user, "utf8").trim()).toBe("");
  expect(readFileSync(project, "utf8")).toBe(
    "references:\n  - name: ink\n    git: https://x.dev/ink.git\n",
  );
  await press("x", "s");
  expect(readFileSync(project, "utf8").trim()).toBe("");
});

it("shows a skill's files before adding it, and asks before removing one", async () => {
  const { press, frame, add, remove } = await open();
  await press(DOWN, DOWN, DOWN, ENTER, ENTER);
  await vi.waitFor(() => expect(frame()).toContain("create .agents/skills/test-audit/SKILL.md"));
  await tick();
  expect(add).not.toHaveBeenCalled();
  await press(ENTER);
  expect(add).toHaveBeenCalledOnce();
  await press(DOWN, "x");
  expect(frame()).toContain("Remove mine from this project?");
  await press("n", "x", "y");
  expect(remove).toHaveBeenCalledExactlyOnceWith("mine");
  expect(frame()).toContain("Removed mine.");
});

it("opens references from the config, and esc goes back there with unsaved edits kept", async () => {
  const { press, frame } = await open();
  await press(DOWN, ENTER, DOWN, " ", UP, UP, ENTER);
  expect(frame()).toContain("back to config");
  await press("a", "ink", DOWN, DOWN, "~/ink", ENTER, ESC);
  await vi.waitFor(() => expect(frame()).toContain("What init uses"));
  expect(frame()).toContain("ref: ink");
  await press(DOWN, DOWN);
  expect(frame()).toMatch(/GitHub repo +yes/);
  await press(ESC);
  await vi.waitFor(() => expect(frame()).toContain("Save your changes?"));
  await press("n");
  expect(frame()).toContain("▸ Config");
});

it("shows a login in a URL only while it is edited, and keeps it when saving", async () => {
  const { press, frame, user } = await open();
  const url = "https://me:fake@x.dev/ink.git";
  const shown = "https://x.dev/ink.git";
  mkdirSync(dirname(user));
  writeFileSync(user, `references:\n  - name: ink\n    git: ${url}\n`);
  const hidden: string[] = [];
  const look = () => hidden.push(frame());
  await press(DOWN, ENTER, UP, UP);
  look();
  await press(ENTER);
  look();
  await press(ENTER);
  look();
  await press(DOWN, DOWN);
  expect(frame()).toContain(url);
  await press(DOWN, "v1", ENTER, "s");
  expect(readFileSync(user, "utf8")).toBe(
    `references:\n  - name: ink\n    git: ${url}\n    ref: v1\n`,
  );

  const skills = await open();
  await skills.press(DOWN, DOWN, DOWN, ENTER, UP, ENTER, url);
  expect(skills.frame()).toContain(url);
  await skills.press(DOWN);
  hidden.push(skills.frame());
  expect(
    hidden.map((page) => ({ shown: page.includes(shown), login: page.includes("fake") })),
  ).toEqual(hidden.map(() => ({ shown: true, login: false })));
});

it("numbers the menu only when the setting is on", async () => {
  const { press, frame, user } = await open();
  await press("2");
  expect(frame()).toContain("▸ Set up this project");
  await press(UP, UP, ENTER, ENTER);
  expect(frame()).toContain("● on");
  await press(ESC);
  await vi.waitFor(() => expect(frame()).toContain("6. Settings"));
  expect(readFileSync(user, "utf8")).toBe("menuNumbers: true\n");
  await press("5");
  await vi.waitFor(() => expect(frame()).toContain("✓ fine"));
});

it("writes nothing on a dry run, and won't edit a file with errors", async () => {
  const dry = await open(true);
  await dry.press(DOWN, ENTER, DOWN, " ", "s");
  expect(dry.frame()).toContain("Dry run: nothing was saved.");
  expect(() => readFileSync(dry.user)).toThrow();

  const broken = await open();
  writeFileSync(broken.project, "githb: true\n");
  await broken.press(DOWN, ENTER, "\t", DOWN, " ");
  expect(broken.frame()).toContain("Fix them by hand first");
  expect(broken.frame()).not.toContain("unsaved changes");
});
