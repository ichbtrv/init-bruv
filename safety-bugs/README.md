# Safety bugs

A passing test suite doesn't prove that safety-critical code is tested. Each JSON file here is a bug that must never ship. The check applies one at a time, in memory, runs the test that should notice, and fails if that test still passes.

Add one when you write or change code that protects something: login, permissions, signatures, file paths, deletes, payments or git safety.

## Adding one

The file name is the bug's id, e.g. `webhook-signature.json`:

```json
{
  "invariant": "A webhook with a wrong signature is rejected.",
  "file": "src/webhook.ts",
  "find": "if (!valid) return reject();",
  "replace": "",
  "test": "src/webhook.test.ts",
  "filter": "rejects a wrong signature"
}
```

- `find` must match exactly once in `file`, so a refactor that moves the code fails here instead of testing nothing.
- `replace` must leave code that still runs. A syntax error makes every test fail and proves nothing.
- `filter` is part of the test's name. That test must pass without the bug.
- The bug reaches files the test imports or reads itself, not a program it starts from built output. If nothing loads the file, the check says so.
- A run that takes longer than two minutes is stopped and counts as an error, not as caught.

## Running it

It runs in CI with `sh .githooks/run-checks --all`, and before a push if `pushChecks` is on. It never runs at commit, because it runs tests many times. To run every bug, or one, or only check that they can still be applied:

```sh
node .githooks/check-safety.mjs
node .githooks/check-safety.mjs --only webhook-signature
node .githooks/check-safety.mjs --dry-run
```

**When a bug isn't caught,** fix or add the test. Never delete the entry, or change it to something easier to catch, to make the check pass.
