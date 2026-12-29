import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { readConfigSources, saveConfig } from "../src/application/setup/config.ts";
import { parseOption, parseReference, updateConfigText } from "../src/domain/config/config-edit.ts";
import { type ConfigLayer, parseConfig } from "../src/domain/config/config.ts";
import { tempDir } from "./helpers.ts";

const template = readFileSync(join(import.meta.dirname, "../templates/user-config.yaml"), "utf8");
const edit = (text: string, change: (layer: ConfigLayer) => ConfigLayer) => {
  const updated = updateConfigText(text, change(parseConfig(text, "").layer));
  if ("problem" in updated) throw new Error(updated.problem);
  return updated.text;
};

describe("updateConfigText", () => {
  it("keeps every comment of the starter file, and restores it when the key is cleared", () => {
    const set = edit(template, (layer) => ({
      ...layer,
      protected: ["main", "dev"],
      github: false,
    }));
    for (const line of template.split("\n")) expect(set).toContain(line);
    expect(set).toContain("protected: [main, dev]\ngithub: false\n");
    expect(edit(set, () => ({})).trim()).toBe(template.trim());
  });

  it("changes only the keys and references that differ", () => {
    const text = [
      "# mine",
      "protected: [main] # hooks",
      "github: true",
      "references:",
      "  - name: a # first",
      "    path: ~/a",
      "    about: old",
      "  - name: b",
      "    path: ~/b",
      "  - name: c # third",
      "    git: https://x.dev/c.git",
      "",
    ].join("\n");
    const updated = edit(text, ({ github: _github, ...layer }) => ({
      ...layer,
      references: [
        { name: "a", git: "https://x.dev/a.git" },
        layer.references![2]!,
        { name: "d", path: "~/d" },
      ],
    }));
    expect(updated).toBe(
      [
        "# mine",
        "protected: [main] # hooks",
        "references:",
        "  - name: a # first",
        "    git: https://x.dev/a.git",
        "  - name: c # third",
        "    git: https://x.dev/c.git",
        "  - name: d",
        "    path: ~/d",
        "",
      ].join("\n"),
    );
  });

  it("quotes text that YAML would read as something else", () => {
    for (const name of ["yes: no # x", "123", "true", "- a", "ünï 'q' \"w\""]) {
      expect(
        parseConfig(
          edit("", () => ({ name })),
          "",
        ).layer,
      ).toEqual({ name });
    }
  });
});

describe("saveConfig", () => {
  it("creates a missing file, and refuses to overwrite one that changed or has errors", () => {
    const root = tempDir();
    const env = { XDG_CONFIG_HOME: join(root, "xdg") };
    const { user, project } = readConfigSources(root, env);
    saveConfig(user, { github: true });
    expect(readFileSync(user.file, "utf8")).toBe("github: true\n");

    writeFileSync(project.file, "github: false\n");
    expect(saveConfig(project, { github: true })).toEqual({
      problem: `${project.file} changed since it was opened, so nothing was saved.`,
    });
    writeFileSync(project.file, "protcted: [main]\n");
    expect(saveConfig(readConfigSources(root, env).project, { github: true })).toEqual({
      problem: `${project.file} has errors. Fix them by hand first.`,
    });
    expect(readFileSync(project.file, "utf8")).toBe("protcted: [main]\n");
    expect(existsSync(user.file)).toBe(true);
  });
});

describe("typed values", () => {
  it("reads options the way the config file does", () => {
    expect(parseOption("protected", " main, dev ")).toEqual({ value: ["main", "dev"] });
    expect(parseOption("protected", " , ")).toHaveProperty("error");
    expect(parseOption("name", "true")).toEqual({ value: "true" });
    expect(parseOption("github", "maybe")).toHaveProperty("error");
    expect(parseOption("fill", "")).toEqual({ value: undefined });
    expect(parseOption("docsChecks", "links, size")).toEqual({ value: ["links", "size"] });
    expect(parseOption("docsChecks", "none")).toEqual({ value: [] });
    expect(parseOption("docsChecks", "link")).toHaveProperty("error");
    expect(parseOption("docsMaxBytes", "30000")).toEqual({ value: 30000 });
    expect(parseOption("docsMaxBytes", "big")).toHaveProperty("error");
    expect(parseOption("ciCommands", "pnpm lint, pnpm test")).toEqual({
      value: ["pnpm lint", "pnpm test"],
    });
    expect(parseOption("ciCommands", "none")).toEqual({ value: [] });
    expect(parseOption("ciCommands", "a\nb")).toEqual({
      error: "ciCommands takes a list of commands, each on one line",
    });
  });

  it("rejects a reference that's incomplete or badly named", () => {
    const draft = {
      name: "ink",
      kind: "git" as const,
      source: "https://x.dev/ink.git",
      ref: " v6 ",
      about: "",
    };
    expect(parseReference(draft)).toEqual({
      reference: { name: "ink", git: "https://x.dev/ink.git", ref: "v6" },
    });
    expect(parseReference({ ...draft, source: " " })).toHaveProperty("error");
    expect(parseReference({ ...draft, name: "../x" })).toHaveProperty("error");
  });
});
