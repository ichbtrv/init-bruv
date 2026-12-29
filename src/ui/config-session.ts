import { useState } from "react";
import {
  type ConfigSource,
  type ConfigSources,
  sameLayer,
  type Scope,
} from "../domain/config/config-edit.ts";
import type { ConfigLayer } from "../domain/config/config.ts";

export const SCOPES: readonly Scope[] = ["user", "project"];
export const SCOPE_LABELS = { user: "Your defaults", project: "This project" };
export type Status = { text: string; bad?: boolean };
export type SaveConfig = (
  source: ConfigSource,
  next: ConfigLayer,
) => { file: string } | { problem: string };

const layersOf = (sources: ConfigSources) => ({
  user: sources.user.layer,
  project: sources.project.layer,
});

/** The unsaved edits that the config and references screens share. */
export function useConfigSession(
  read: () => ConfigSources,
  saveConfig: SaveConfig,
  dryRun: boolean,
) {
  const [sources, setSources] = useState(read);
  const [draft, setDraft] = useState<Record<Scope, ConfigLayer>>(() => layersOf(sources));
  const changed = SCOPES.filter((scope) => !sameLayer(draft[scope], sources[scope].layer));

  const save = (): Status => {
    if (!changed.length) return { text: "Nothing to save." };
    if (dryRun) return { text: "Dry run: nothing was saved." };
    const saved: Scope[] = [];
    let problem = "";
    try {
      for (const scope of changed) {
        const result = saveConfig(sources[scope], draft[scope]);
        if ("problem" in result) {
          problem = result.problem;
          break;
        }
        saved.push(scope);
      }
    } catch (error) {
      problem = error instanceof Error ? error.message : String(error);
    }
    const fresh = read();
    setSources({
      user: saved.includes("user") ? fresh.user : sources.user,
      project: saved.includes("project") ? fresh.project : sources.project,
    });
    const files = saved.map((scope) => sources[scope].file).join(" and ");
    return problem
      ? { text: `${problem}${files ? ` (${files} was saved.)` : ""}`, bad: true }
      : { text: `Saved ${files}` };
  };

  return {
    sources,
    draft,
    changed,
    dryRun,
    save,
    update: (layers: Partial<Record<Scope, ConfigLayer>>) =>
      setDraft((old) => ({ ...old, ...layers })),
    /** Drops unsaved edits and reads the files again. */
    reload: () => {
      const fresh = read();
      setSources(fresh);
      setDraft(layersOf(fresh));
    },
  };
}

export type ConfigSession = ReturnType<typeof useConfigSession>;
