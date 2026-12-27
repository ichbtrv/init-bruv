import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll } from "vitest";
import { gitIsolation } from "./git-env.ts";

// Vitest runs this before each test file. XDG_CONFIG_HOME wins over HOME, so an empty folder hides the real user config.
const configHome = mkdtempSync(join(tmpdir(), "init-bruv-test-config-"));
Object.assign(process.env, gitIsolation, { XDG_CONFIG_HOME: configHome });
afterAll(() => rmSync(configHome, { recursive: true, force: true }));
