import { isAbsolute, normalize } from "node:path";

type Source = { place: string; path: string; sshUser?: string };

const DEFAULT_PORTS: Record<string, string> = { ssh: ":22", https: ":443" };
const URL_FORM = /^([a-z][a-z0-9+.-]*):\/\/(?:([^/]*)@)?([^/]*)\/*(.*)$/i;
const SCP_FORM = /^(?:([^/@:]+)@)?(\[[^\]]+\]|[^/:]+):(.+)$/;

export function isLocalSource(source: string) {
  return isAbsolute(source) || !(URL_FORM.test(source) || SCP_FORM.test(source));
}

/** Whether two git URLs or absolute paths lead to the same repo, however each is written. */
export function sameSource(a: string, b: string) {
  const [x, y] = [parseSource(a), parseSource(b)];
  const otherUser = x.sshUser !== undefined && y.sshUser !== undefined && x.sshUser !== y.sshUser;
  return x.place === y.place && x.path === y.path && !otherUser;
}

export function withoutLogins(text: string) {
  return text.replace(
    /([a-z][a-z0-9+.-]*):\/\/([^/]*)@/gi,
    (_, scheme: string, login: string) =>
      `${scheme}://${/ssh/i.test(scheme) ? `${login.split(":")[0]}@` : ""}`,
  );
}

function parseSource(source: string): Source {
  if (isLocalSource(source)) return localSource(source);
  const url = URL_FORM.exec(source);
  if (!url) {
    const [, user = "", host = "", path = ""] = SCP_FORM.exec(source)!;
    return { place: host.toLowerCase(), path: repoPath(path), sshUser: user };
  }
  const [, rawScheme = "", login = "", rawHost = "", path = ""] = url;
  const scheme = rawScheme.toLowerCase();
  if (scheme === "file") return localSource(source.slice("file://".length));
  const host = rawHost.toLowerCase();
  const port = DEFAULT_PORTS[scheme];
  if (port === undefined) return { place: `${scheme}://${host}`, path: repoPath(path) };
  return {
    place: host.endsWith(port) ? host.slice(0, -port.length) : host,
    path: repoPath(path),
    ...(scheme === "ssh" && { sshUser: login.split(":")[0] }),
  };
}

function localSource(path: string): Source {
  return { place: "", path: normalize(path).replace(/(?<=.)[/\\]+$/, "") };
}

function repoPath(path: string) {
  return path.replace(/\/+$/, "").replace(/\.git$/, "");
}
