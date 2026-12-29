import { useApp } from "ink";
import { useState } from "react";
import type { Setup } from "../application/setup/lifecycle.ts";
import { type ConfigSources, effective, type Scope } from "../domain/config/config-edit.ts";
import type { Config } from "../domain/config/config.ts";
import type { Answers } from "../domain/planning/plan.ts";
import type { OutsideSkill, SkillRequest } from "../domain/planning/skills.ts";
import { type SaveConfig, useConfigSession } from "./config-session.ts";
import { ConfigScreen, type ConfigView } from "./ConfigScreen.tsx";
import { Menu, type MenuChoice } from "./Menu.tsx";
import { ReferencesScreen } from "./ReferencesScreen.tsx";
import { Report } from "./Report.tsx";
import { SettingsScreen } from "./SettingsScreen.tsx";
import { SetupScreen } from "./SetupScreen.tsx";
import { type SkillActions, SkillsScreen } from "./SkillsScreen.tsx";

type Page =
  | { kind: "setup"; setup: Setup }
  | { kind: "setup-problem"; text: string }
  | { kind: "menu" | "config" | "skills" | "doctor" | "settings" }
  | {
      kind: "references";
      from: "menu" | "config";
      focus: { scope: Scope; name: string | undefined };
    };
type Props = {
  root: string;
  /** Config and setup opened on their own exit when they close; otherwise pages return to the menu. */
  start: "menu" | "config" | "setup";
  dryRun: boolean;
  colorDepth: number;
  readConfig: () => ConfigSources;
  saveConfig: SaveConfig;
  readRefStatus: (config: Config) => Record<string, string>;
  runDoctor: () => string;
  runRefs: () => string;
  loadSkill: (request: SkillRequest) => OutsideSkill | { problem: string };
  skillActions: SkillActions;
  /** Reads the project again each time, or says why it can't be set up yet. */
  readSetup: () => Setup | { problem: string };
  onSetup: (setup: Setup, answers: Answers) => void;
};

export function App({
  root,
  start,
  dryRun,
  colorDepth,
  readConfig,
  saveConfig,
  readRefStatus,
  runDoctor,
  runRefs,
  loadSkill,
  skillActions,
  readSetup,
  onSetup,
}: Props) {
  const { exit } = useApp();
  const session = useConfigSession(readConfig, saveConfig, dryRun);
  const setupPage = (): Page => {
    const setup = readSetup();
    return "problem" in setup
      ? { kind: "setup-problem", text: setup.problem }
      : { kind: "setup", setup };
  };
  const [page, setPage] = useState<Page>(() => (start === "setup" ? setupPage() : { kind: start }));
  const [last, setLast] = useState<MenuChoice>("init");
  const [configView, setConfigView] = useState<ConfigView>({ scope: "user", row: 0 });

  const toMenu = () => {
    if (start !== "menu") return exit();
    session.reload();
    setPage({ kind: "menu" });
  };
  const choose = (choice: MenuChoice) => {
    if (choice === "quit") return exit();
    // The files may have been edited by hand since the menu opened.
    session.reload();
    setLast(choice);
    if (choice === "init") return setPage(setupPage());
    setPage(
      choice === "references"
        ? { kind: choice, from: "menu", focus: { scope: "user", name: undefined } }
        : { kind: choice },
    );
  };

  switch (page.kind) {
    case "menu":
      return (
        <Menu
          root={root}
          dryRun={dryRun}
          numbers={effective("menuNumbers", session.draft)?.value === true}
          colorDepth={colorDepth}
          initial={last}
          onChoose={choose}
        />
      );
    case "setup":
      return (
        <SetupScreen
          setup={page.setup}
          dryRun={dryRun}
          colorDepth={colorDepth}
          loadSkill={loadSkill}
          onDone={(answers) => {
            onSetup(page.setup, answers);
            exit();
          }}
          onBack={toMenu}
        />
      );
    case "setup-problem":
      return (
        <Report
          title="Set up this project"
          busy=" "
          colorDepth={colorDepth}
          load={() => page.text}
          onBack={toMenu}
        />
      );
    case "config":
      return (
        <ConfigScreen
          session={session}
          view={configView}
          colorDepth={colorDepth}
          onView={setConfigView}
          onReferences={(name) =>
            setPage({
              kind: "references",
              from: "config",
              focus: { scope: configView.scope, name },
            })
          }
          onBack={toMenu}
        />
      );
    case "references":
      return (
        <ReferencesScreen
          session={session}
          focus={page.focus}
          fromConfig={page.from === "config"}
          colorDepth={colorDepth}
          readStatus={readRefStatus}
          runSync={runRefs}
          onBack={page.from === "config" ? () => setPage({ kind: "config" }) : toMenu}
        />
      );
    case "skills":
      return (
        <SkillsScreen
          actions={skillActions}
          dryRun={dryRun}
          colorDepth={colorDepth}
          onBack={toMenu}
        />
      );
    case "settings":
      return <SettingsScreen session={session} colorDepth={colorDepth} onBack={toMenu} />;
    case "doctor":
      return (
        <Report
          title="Doctor"
          busy="Checking…"
          colorDepth={colorDepth}
          load={runDoctor}
          onBack={toMenu}
        />
      );
  }
}
