import assert from "node:assert/strict";
import { test } from "node:test";
import { formatTide } from "../src/index.js";

test("formats a tide with one decimal", () => {
  assert.equal(formatTide({ kind: "high", time: "06:40", metres: 4.23 }), "HIGH 06:40  4.2 m");
});
