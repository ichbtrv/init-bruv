export const withParents = (path: string) =>
  path.split("/").map((_, i, parts) => parts.slice(0, i + 1).join("/"));
export const refusedLink = (path: string, isLinkAt: (path: string) => boolean) =>
  withParents(path).find(isLinkAt);
