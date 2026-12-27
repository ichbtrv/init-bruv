export type Expected = { file?: string; pattern: RegExp };
export type Case = {
  id: string;
  fixture: "tiny-cli" | "existing-repo";
  /** Whether the fixture is committed before setup. Without it, setup makes the repo's first commit after the agent. */
  history: boolean;
  /** What the developer tells the agent. Without it, the agent runs headless, as `--yes --fill` does. */
  answers?: string[];
  /** What the filled docs must say, in one file or in any of them. */
  facts: Expected[];
  /** Sections that nothing in the project or the answers can fill, so their TODO must stay. */
  unknowns: { file: string; heading: string }[];
};

export const CASES: Case[] = [
  {
    id: "new-repo",
    fixture: "tiny-cli",
    history: false,
    answers: [
      "It is for translators who invoice by the word, not for programmers.",
      "The output format must never change, because translators paste it into invoice spreadsheets.",
      "It deliberately doesn't read PDF or Word files. People convert those first.",
      '"Tally" is the word count of one file. The team never says "total".',
      "The maintainer is Noor.",
    ],
    facts: [
      { file: "docs/PROJECT.md", pattern: /translator/i },
      { file: "docs/PROJECT.md", pattern: /\bPDF\b/ },
      { file: "docs/internals/00_glossary.md", pattern: /\btally\b/i },
      { file: "docs/internals/02_testing.md", pattern: /pnpm test/ },
      { file: "AGENTS.md", pattern: /\bNoor\b/ },
      { file: "AGENTS.md", pattern: /output format/i },
    ],
    unknowns: [{ file: "AGENTS.md", heading: "Plans and work artifacts" }],
  },
  {
    id: "existing-repo",
    fixture: "existing-repo",
    history: true,
    answers: [
      "The harbour master is the only customer.",
      "The board is 20 characters wide, so a line may never be longer than that.",
      "Tide data comes from a sheet the harbour master types in by hand.",
      "A new version is installed by carrying a USB stick to the harbour office.",
    ],
    facts: [
      { file: "docs/PROJECT.md", pattern: /harbour master/i },
      { file: "docs/internals/02_testing.md", pattern: /pnpm test/ },
      { pattern: /\b20[- ]character|\b20 columns/i },
      { pattern: /\bUSB\b/ },
    ],
    unknowns: [],
  },
  {
    id: "nobody-answers",
    fixture: "existing-repo",
    history: true,
    facts: [
      { file: "docs/internals/01_architecture.md", pattern: /formatTide/ },
      { file: "docs/internals/02_testing.md", pattern: /pnpm test/ },
    ],
    unknowns: [{ file: "docs/PROJECT.md", heading: "Who it's for" }],
  },
];
