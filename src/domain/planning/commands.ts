export const NAME = /^\w[\w:.-]*$/;

const OTHER_PACKAGE =
  /^(-w|-C|-F|-r|-ws|--(workspaces?|workspace-root|include-workspace-root|if-present|prefix|dir|cwd|filter|recursive)(=.*)?)$/;
const PNPM_AND_YARN_COMMANDS = new Set(
  "add audit bin cache cat-file ci completion config constraints create dedupe deploy dlx doctor env exec explain fetch global help import info init install install-test licenses link list ln login logout ls node npm outdated owner pack patch patch-commit patch-remove plugin policies prune publish rebuild rb remove rm root run search self-update server set setup stage store tag team test unlink unplug uninstall up update upgrade upgrade-interactive version versions why workspace workspaces".split(
    " ",
  ),
);

export function shellCommands(text: string) {
  return text
    .replace(/\r\n/g, "\n")
    .replace(/<<-?[ \t]*(['"]?)(\w+)\1[\s\S]*?^[ \t]*\2[ \t]*$/gm, "")
    .replace(/'[^']*'|"(?:\\.|[^"\\])*"|(^|\s)#.*$/gm, (match, space?: string) =>
      space === undefined ? "''" : space,
    )
    .replace(/<[^\s<>](?:[^<>\n]*[^\s<>])?>/g, "''")
    .replace(/\\\n/g, " ")
    .split(/\n|&&|\|\||[;|&]/)
    .map((command) =>
      command
        .trim()
        .replace(/^\$\s+/, "")
        .replace(/^(?:[A-Za-z_]\w*=[^\s$`(]*\s+)+/, ""),
    )
    .filter(Boolean);
}

export type ScriptCall = { name: string; mustBeScript: boolean };

export function scriptCall(command: string): ScriptCall | undefined {
  const [manager, ...rest] = command.split(/\s+/);
  const end = rest.indexOf("--");
  const args = end === -1 ? rest : rest.slice(0, end);
  if (
    !manager ||
    !/^(npm|pnpm|yarn|bun)$/.test(manager) ||
    args.some((arg) => OTHER_PACKAGE.test(arg))
  )
    return undefined;
  const call = (name: string | undefined, mustBeScript: boolean) =>
    name && NAME.test(name) ? { name, mustBeScript } : undefined;
  const isNpm = manager === "npm" || manager === "pnpm";
  const [first, second] = args;
  if (first === "run" || (first === "run-script" && isNpm)) return call(second, isNpm);
  if (isNpm && (first === "test" || first === "t" || first === "tst")) return call("test", true);
  if (first === "start" && manager !== "bun") return call("start", false);
  if (manager === "npm" || manager === "bun" || !first || PNPM_AND_YARN_COMMANDS.has(first))
    return undefined;
  return call(first, false);
}
