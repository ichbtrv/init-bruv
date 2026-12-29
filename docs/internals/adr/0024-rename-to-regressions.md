---
description: The folder of bugs that must never ship is called regressions and its setting regressionTests, and the former names fail with the fix.
issue: none
status: accepted
last_updated: 2026-12-28
---

# 0024. Rename safety-bugs to regressions

## Context

The folder `safety-bugs/` holds bugs that must never ship, each with the test that has to catch it. The maintainer wants it called `regressions/`. The setting that turns the check on was called `safetyTests`. Projects already set up have the former names, in files that belong to the developer.

## Decision

- **New name everywhere:** `regressions/` in this repo, the templates and the check. The term is "regression".
- **The setting follows:** `regressionTests` in config, `--regression-tests` as a flag.
- **The former key is an error** that names the new one.
- **The former folder fails the check.** While `safety-bugs/` holds a `.json` file, the check and `doctor` fail and print the command that moves the files.

The `check-safety` scripts and the `SAFETY_TESTS` line in `run-checks` keep their names. `init` reads that line to learn whether the check is on, so a new name would turn it off in every existing project.

## Boundaries and invariants

- Only `regressions/` is read. The two folders are never merged.
- The CLI never moves or deletes the former folder, and never edits the former key.

## Alternatives

- **Rename only:** the updated check would find no bugs in an existing project, and pass without testing anything.
- **Keep reading the former names**, as [ADR 0019](./0019-rename-to-init-bruv.md) does for config: both names would stay in use for good, to save one small edit per project.
- **Change the files automatically:** they belong to the developer.

## Consequences

- An existing project's check fails after its next `init`, until the files are moved.
- A config file with the former key stops `init` until the key is changed.
- The former names stay in the code only to detect them.
- The new name is more general. A project that turns on `regressionTests` and already keeps other `.json` files in `regressions/` gets an error for each.
