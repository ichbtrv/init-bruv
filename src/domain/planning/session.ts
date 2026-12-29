export type StagedEntry = { path: string; mode: string; oid: string };

export type Snapshot = {
  branch: string | undefined;
  tips: string[];
  files: ReadonlyMap<string, string>;
  unseen: string[];
  staged: StagedEntry[];
  unsaved: ReadonlySet<string>;
};

export type SessionChanges = {
  byAgent: string[];
  heldBack: string[];
  unstaged: StagedEntry[];
  commits: string[];
};

export type AfterSession = {
  files: ReadonlyMap<string, string>;
  index: ReadonlySet<string>;
  commits: string[];
  isOnDisk: (path: string) => boolean;
};

export function changesSince(
  before: Snapshot,
  { files, index, commits, isOnDisk }: AfterSession,
  ours: ReadonlySet<string>,
): SessionChanges {
  const wasUnseen = (path: string) =>
    before.unseen.some((unseen) =>
      unseen.endsWith("/") ? path.startsWith(unseen) : path === unseen,
    );
  const changed = [...new Set([...before.files.keys(), ...files.keys()])].filter(
    (path) =>
      before.files.get(path) !== files.get(path) &&
      !wasUnseen(path) &&
      (files.has(path) || !isOnDisk(path)),
  );
  const isDevelopers = (path: string) => before.unsaved.has(path) && !ours.has(path);
  const developersContent = new Set(
    [...before.unsaved].filter(isDevelopers).map((path) => before.files.get(path)),
  );
  const holdsDevelopersWork = (path: string) =>
    isDevelopers(path) || (!before.files.has(path) && developersContent.has(files.get(path)));
  return {
    byAgent: changed.filter((path) => !holdsDevelopersWork(path)).sort(),
    heldBack: changed.filter(holdsDevelopersWork).sort(),
    unstaged: before.staged.filter(
      ({ path, mode, oid }) => !index.has(`${mode} ${oid} 0\t${path}`),
    ),
    commits,
  };
}
