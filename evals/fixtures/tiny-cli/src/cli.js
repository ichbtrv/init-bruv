#!/usr/bin/env node
import { readFileSync } from "node:fs";
import { countWords, formatCount } from "./count.js";

const args = process.argv.slice(2);
const json = args.includes("--json");
const files = args.filter((arg) => !arg.startsWith("--"));

if (!files.length) {
  console.error("Name at least one file: wordtally [--json] <file...>");
  process.exit(2);
}

for (const file of files) console.log(formatCount(file, countWords(readFileSync(file, "utf8")), json));
