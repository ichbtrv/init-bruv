import assert from "node:assert/strict";
import { test } from "node:test";
import { countWords, formatCount } from "../src/count.js";

test("counts words separated by a space", () => {
  assert.equal(countWords("one two three"), 3);
});

test("prints a tab-separated line, or JSON", () => {
  assert.equal(formatCount("a.txt", 3, false), "3\ta.txt");
  assert.equal(formatCount("a.txt", 3, true), '{"file":"a.txt","words":3}');
});
