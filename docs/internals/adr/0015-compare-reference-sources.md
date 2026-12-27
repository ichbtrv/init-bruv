---
description: Two spellings of one repo are the same reference source, and any doubt counts as a different one.
issue: none
status: accepted
last_updated: 2026-12-24
---

# 0015. Compare reference sources by the repo they lead to

## Context

Sync has to replace a clone when its source changes, but the same repo has many URLs. This decision was already in force. It was moved here from the architecture page.

## Decision

- SSH and HTTPS URLs match when the host and path do. A login, a default port, a trailing slash and `.git` are ignored, so changing how you connect doesn't discard a clone. The fetch then uses the configured spelling.
- When in doubt it is a mismatch, because a needless clone is cheaper than the wrong repo. A different port, SSH user or letter case in the path is one. So is `.git` on a local path, where `lib` and `lib.git` can be two folders.

## Boundaries and invariants

- Sync and `doctor` use the same comparison, in [`same-source.ts`](../../../src/domain/references/same-source.ts), so `doctor` can't call a clone synced that sync would replace.
- A reference is real files, never a symlink. Sync works in a temporary sibling and swaps it in, so a failed sync leaves the existing copy in place.
- When a replacement fails, the error, the generated README and the reference's status all say that the old clone isn't current.
- Logins are taken out of every URL that is shown. An SSH user stays, because it is part of the source.
- A git copy gets a `refs/ichbtrv-init/pinned` ref, which `doctor` compares `HEAD` with.

## Alternatives

- **Compare the URLs as text:** switching from HTTPS to SSH would clone again.

## Consequences

- An unusual but equal spelling costs one more clone.
