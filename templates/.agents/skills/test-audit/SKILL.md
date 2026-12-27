---
name: test-audit
description: Judge whether tests are worth keeping - a gate for each new test, and a way to find and prune weak, duplicate or slow ones. Use when writing, changing or reviewing tests, or when asked to audit or clean up a test suite.
---

# Audit tests

A test earns its place by failing when something users care about breaks, and staying quiet otherwise.

**The bar is in `docs/internals/02_testing.md`,** under "Proving a fix", with what to test and how to run it. Read it first. This file is how to apply that bar, and it never adds to it or lowers it. If the project has no such page, look for its testing rules in `AGENTS.md`, and ask the developer if there are none.

## Before you add a test

Answer these in a sentence each:

1. **What breaks for whom** if this test didn't exist and the code went wrong?
2. **Which realistic mistake** makes it fail?
3. **Why don't the types, lint and existing tests catch it?** Search for them. Extend an existing test or table before you add a new one.
4. **Does it test through the door users come in by?** If it needs an export or option that nothing else uses, test one level up.

If you can't answer one, don't add the test. A fix still needs proof, but the proof can be a command and its output.

Then see it fail. Run a regression test against the broken code and check that it fails for the reason you expect. A test that never failed proves nothing.

## Signs of a weak test

- It passes whatever the code does: no real assertion, or one that can't be false.
- It works out the expected value with the code it is testing.
- It checks its own mock: the mock returns the answer, and the test finds it.
- It repeats the source: a copied list or constant, or a search for a string in a file.
- It breaks when you rename or reorganize code and nothing changed for a user.
- Another test already fails for the same mistake.
- Its name promises more than it checks.
- It never runs: skipped, or behind a flag that CI doesn't set.
- It keeps code alive that only tests call.

These are reasons to look, not verdicts. A slow test, or one that reads a file, can be the only guard on something important. Make a slow one faster before you think of deleting it.

## Audit a suite

1. **Choose one area.** One component or folder at a time. Report what you find before you edit.
2. **Get a baseline.** Run its tests and note the result and the time. A test that already fails may have found a bug: investigate it, don't delete it.
3. **Read the test and the code it covers.** Check its history (`git log --follow <file>`) for the bug it was written for.
4. **Collect evidence for each candidate:** its name and file, the mistake it could catch, and which other test catches that. If you can't name the other test, or show that the mistake can't happen or doesn't matter, keep it.
5. **Prove a duplicate.** Break the code on purpose in the way the test guards against, and check that the other test fails. Undo it by hand straight away, and check `git diff`. Do this only in files with no uncommitted work of the developer's.
6. **Then choose:** keep, merge into another test, rewrite at a better level, or delete. When you delete the last test of code nothing else calls, delete that code too.

Never delete a test because it fails, or to make a change pass. Be slow to remove tests for security, data loss, migrations or git safety. If the project has a `safety-bugs/` folder, a test named there stays.

## Hand back

Run the commands under "Verifying" in `AGENTS.md`. Then say what you removed, merged or rewrote and what now covers each; what looked weak but stays, and why; time before and after if speed was the point; and any bug you found. Few or no deletions is a fine result. Commit or push only if the developer asked.
