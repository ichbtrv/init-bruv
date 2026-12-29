import { delimiter, join, posix } from "node:path";
import { parseManifest } from "../../domain/planning/ci.ts";
import { NAME, scriptCall, shellCommands } from "../../domain/planning/commands.ts";
import {
  isExecutable,
  pathExists,
  readOrEmpty,
} from "../../infrastructure/filesystem/project-files.ts";
import { git, readRevisions } from "../../infrastructure/git/git.ts";

type Doc = { file: string; text: string };
type Names = readonly string[] | undefined;
type Source = { file: string; read: (text: string) => Names };
type Mention = { name: string; quote: string; kind: string; sources: readonly Source[] };
const SCRIPTS: Source = {
  file: "package.json",
  read: (text) => Object.keys(parseManifest(text)?.scripts ?? {}),
};
const PACKAGES: Source = {
  file: "package.json",
  read: (text) => parseManifest(text)?.dependencies ?? [],
};
const MAKE_TARGETS: Source = {
  file: "Makefile",
  read: (text) => (/^-?s?include\s|^[^\t#\n]*%[^\n]*:/m.test(text) ? undefined : targetNames(text)),
};
const JUST_RECIPES: Source = {
  file: "justfile",
  read: (text) => (/^(import|mod)\??\s/m.test(text) ? undefined : targetNames(text)),
};
const MCP_SERVERS: Source = { file: ".mcp.json", read: mcpServers };
const PAST_RECORD = /(^|\/)(adrs?|decisions|archived?|changes|history|changelog[^/]*)(\/|\.md$)/i;

const SHELL_WORDS = new Set(
  "alias bg break builtin case cd command continue declare dirs disown do done echo elif else enable esac eval exec exit export false fc fg fi for function getopts hash help history if in jobs let local popd printf pushd pwd read readonly return select set shift shopt source suspend test then time times trap true type typeset ulimit umask unalias unset until wait while".split(
    " ",
  ),
);

export function driftNotes(
  root: string,
  { docs, skills, files }: { docs: Doc[]; skills: Doc[]; files: string[] },
  env: NodeJS.ProcessEnv,
) {
  const pages = [...docs.filter(({ file }) => !PAST_RECORD.test(file)), ...skills].map((doc) => ({
    ...doc,
    ...readCode(doc.text),
  }));
  const isGonePath = findGonePaths(root, files, pages);
  const isGoneName = findGoneNames(root, files);
  const isSkill = new Set(skills.map(({ file }) => file));
  return pages.flatMap(({ file, text, commands, scripts }) => {
    const paths = pathsIn(commands).filter((path) => isGonePath(file, path));
    const mentions = [
      ...commands.flatMap(mentionOf),
      ...(isSkill.has(file) ? serversIn(text) : []),
    ].filter(isGoneName);
    const tools = isSkill.has(file) ? missingTools(text, scripts, env) : [];
    return [
      ...new Set([
        ...(paths.length
          ? [
              `${file} names paths that were removed from the repo: ${shorten([...new Set(paths)])}. Update or remove each mention`,
            ]
          : []),
        ...mentions.map(
          ({ quote, kind, sources }) =>
            `${file} names '${quote}', but that ${kind} was removed from ${sources[0]!.file}. Update or remove the mention`,
        ),
        ...tools.map(
          (tool) =>
            `${file} runs '${tool}', which isn't on your PATH. Install it, or change the skill`,
        ),
      ]),
    ];
  });
}

const shorten = (paths: string[]) =>
  [...paths.slice(0, 5), ...(paths.length > 5 ? [`and ${paths.length - 5} more`] : [])].join(", ");

function readCode(markdown: string) {
  const scripts: string[] = [];
  const rest = markdown
    .replace(/\r\n/g, "\n")
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(
      /^([ \t]*)(`{3,}|~{3,})([^\n]*)\n([\s\S]*?)^[ \t]*\2[ \t]*$/gm,
      (_, _indent, _fence, info: string, body: string) => {
        const language = info.trim().split(/[\s{]/)[0]!.toLowerCase();
        const typed = body.split("\n").filter((line) => /^\s*\$\s/.test(line));
        if (typed.length) scripts.push(typed.join("\n"));
        else if (/^(sh|bash|zsh|shell)$/.test(language)) scripts.push(body);
        return "";
      },
    );
  const spans = [...rest.replace(/\[[^\]]*\]\([^)]*\)/g, "").matchAll(/`([^`\n]+)`/g)].map(
    ([, code]) => code!,
  );
  const commands = [...spans, ...scripts]
    .filter((code) => !/\bcd\s/.test(code))
    .flatMap(shellCommands);
  return { commands, scripts: scripts.flatMap(shellCommands) };
}

function pathsIn(commands: string[]) {
  return commands
    .flatMap((command) => command.split(/\s+/))
    .map((word) => word.replace(/(:\d+)+(-\d+)?$/, ""))
    .filter(
      (word) => word.includes("/") && /^(\.{1,2}\/)*[\w.@][\w.@-]*(\/[\w.@-]+)*\/?$/.test(word),
    );
}

function findGonePaths(
  root: string,
  files: string[],
  pages: { file: string; commands: string[] }[],
) {
  const meanings = (file: string, path: string) =>
    [posix.normalize(path), posix.join(posix.dirname(file), path)]
      .map((option) => option.replace(/\/$/, ""))
      .filter((option) => option !== "." && !/^\.\.(\/|$)/.test(option));
  const isPartOfFile = (path: string) =>
    files.some((file) => `/${file}/`.includes(`/${path}/`) && pathExists(join(root, file)));
  const isPresent = (file: string, path: string) =>
    meanings(file, path).some((option) => pathExists(join(root, option))) ||
    isPartOfFile(path.replace(/^(\.{1,2}\/)+/, "").replace(/\/$/, ""));
  const absent = [
    ...new Set(
      pages.flatMap(({ file, commands }) =>
        pathsIn(commands)
          .filter((path) => !isPresent(file, path))
          .flatMap((path) => meanings(file, path)),
      ),
    ),
  ];
  if (!absent.length) return () => false;
  const list = (...args: string[]) =>
    (
      git(root, ["--literal-pathspecs", "-c", "core.quotePath=false", ...args, "--", ...absent]) ??
      ""
    )
      .split("\n")
      .filter(Boolean);
  const had = [
    ...list("log", "--diff-filter=D", "--no-renames", "--name-only", "--format="),
    ...list("ls-tree", "-r", "--name-only", "HEAD"),
  ];
  const ignored = new Set(
    (
      git(root, [
        "check-ignore",
        "--no-index",
        "--",
        ...absent.flatMap((path) => [path, `${path}/_`]),
      ]) ?? ""
    ).split("\n"),
  );
  const gone = new Set(
    absent.filter(
      (path) =>
        !ignored.has(path) &&
        !ignored.has(`${path}/_`) &&
        had.some((old) => old === path || old.startsWith(`${path}/`)),
    ),
  );
  return (file: string, path: string) =>
    !isPresent(file, path) && meanings(file, path).some((option) => gone.has(option));
}

function mentionOf(command: string): Mention[] {
  const script = scriptCall(command);
  if (script)
    return [
      {
        name: script.name,
        quote: command,
        kind: "script",
        sources: script.mustBeScript ? [SCRIPTS] : [SCRIPTS, PACKAGES],
      },
    ];
  const [tool, name, third] = command.split(/\s+/);
  if (tool === "npx" || tool === "bunx") return named(name, command, "package", PACKAGES);
  if ((tool === "pnpm" || tool === "yarn") && name === "exec")
    return named(third, command, "package", PACKAGES);
  if (/\s(-C|-f|--directory|--file|--makefile|--justfile)\b/.test(command)) return [];
  if (tool === "make") return named(name, command, "target", MAKE_TARGETS);
  return tool === "just" ? named(name, command, "recipe", JUST_RECIPES) : [];
}

const named = (name: string | undefined, quote: string, kind: string, source: Source): Mention[] =>
  name && (NAME.test(name) || /^@[\w.-]+\/[\w.-]+$/.test(name))
    ? [{ name, quote, kind, sources: [source] }]
    : [];

const serversIn = (text: string) =>
  [...text.matchAll(/\bmcp__([A-Za-z0-9-]+(?:_[A-Za-z0-9-]+)*)__/g)].flatMap(([tool, name]) =>
    named(name, tool, "MCP server", MCP_SERVERS),
  );

function findGoneNames(root: string, files: string[]) {
  const now = memo((source: Source) =>
    files
      .filter((file) => posix.basename(file).toLowerCase() === source.file.toLowerCase())
      .map((file) => source.read(readOrEmpty(join(root, file)))),
  );
  const revisions = memo((file: string) => readRevisions(root, file));
  const before = memo(
    (source: Source) => new Set(revisions(source.file).flatMap((text) => source.read(text) ?? [])),
  );
  return ({ name, sources }: Mention) =>
    sources.every((source) => now(source).every((names) => names && !names.includes(name))) &&
    sources.some((source) => before(source).has(name));
}

function memo<Key, Value>(compute: (key: Key) => Value) {
  const values = new Map<Key, Value>();
  return (key: Key) => {
    if (!values.has(key)) values.set(key, compute(key));
    return values.get(key)!;
  };
}

function missingTools(text: string, scripts: string[], env: NodeJS.ProcessEnv) {
  if (!env.PATH) return [];
  const folders = env.PATH.split(delimiter).filter(Boolean);
  const extensions =
    process.platform === "win32" ? (env.PATHEXT ?? ".EXE;.CMD;.BAT").split(";") : [""];
  const allowed = text.match(/^---\r?\n([\s\S]*?)\r?\n---/)?.[1] ?? "";
  const tools = [
    ...[...allowed.matchAll(/\bBash\(\s*([^\s:)*]+)/g)].map(([, tool]) => tool!),
    ...scripts.map((command) => command.split(/\s+/)[0]!),
  ];
  return tools.filter(
    (tool) =>
      /^[a-z][a-z0-9._+-]*$/.test(tool) &&
      !SHELL_WORDS.has(tool) &&
      !new RegExp(`\\b(install|add)\\b.*[\\s/]${tool.replace(/[.+]/g, "\\$&")}\\b`).test(text) &&
      !folders.some((folder) =>
        extensions.some((extension) => isExecutable(join(folder, tool + extension))),
      ),
  );
}

const targetNames = (text: string) =>
  [...text.matchAll(/^[^\s#:][^:\n]*(?=:)/gm)].flatMap(([names]) =>
    names.replace("@", "").split(/[\s=]+/),
  );

function mcpServers(text: string) {
  try {
    const { mcpServers = {} } = JSON.parse(text) as { mcpServers?: Record<string, unknown> };
    return Object.keys(mcpServers).map((name) => name.replace(/[^\w-]/g, "_"));
  } catch {
    return undefined;
  }
}
