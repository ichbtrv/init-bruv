---
description: What to test, how to prove a fix, and which commands to run.
---

# Testing

## Commands

| Command | Use it for |
| --- | --- |
| TODO(maintainer): test command | TODO(maintainer): running one file or the whole suite |
| TODO(maintainer): typecheck / lint command | TODO(maintainer): confirm or remove |

## What to test

- TODO(maintainer): Which layers get unit tests, which get integration tests, what isn't worth testing.

## Proving a fix

Every fix needs proof that it works: a test that fails before the fix and passes after it, a repro command, or before/after output. Say what the proof was when you hand back.

Proof isn't automatically a permanent test. Keep a new test only when both hold:

1. It catches a realistic regression that types, lint and existing tests miss.
2. Users would hit it, or it guards a high-stakes area: security, data loss, migrations, git safety.

Leave out tests for what types already guarantee, trivial logic, tests that mirror mock calls, and cosmetic tweaks. Extend an existing test or table before adding a new one. Zero new tests is a valid outcome.

## Async & timing

No sleeps or polling. TODO(maintainer): How to drain async work deterministically in this codebase.

## Fixtures & test data

TODO(maintainer): Where fixtures live and how to refresh them. Copy, don't symlink, real data.

## Related

- [Development setup](../operations/00_development.md)
