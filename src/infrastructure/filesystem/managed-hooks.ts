import { join } from "node:path";
import {
  bakedDocsChecks,
  bakedDocsMaxBytes,
  bakedPushCommands,
  bakedSwitch,
  DOC_SIZE_SCRIPT,
  DOCS_SCRIPT,
  PRE_PUSH,
  RUN_CHECKS,
} from "../../domain/rules/rules.ts";
import { readOrEmpty } from "./project-files.ts";

export function readManagedChecks(root: string) {
  const runChecks = readOrEmpty(join(root, RUN_CHECKS));
  const prePush = readOrEmpty(join(root, PRE_PUSH));
  return {
    managedDocsChecks: bakedDocsChecks(runChecks),
    managedArchitectureChecks: bakedSwitch(runChecks, "ARCHITECTURE_CHECKS"),
    managedRegressionTests: bakedSwitch(runChecks, "SAFETY_TESTS"),
    managedPushChecks: bakedSwitch(prePush, "PUSH_CHECKS"),
    managedPushCommands: bakedPushCommands(prePush),
    // Before v7 the limit was in check-docs.mjs.
    managedDocsMaxBytes:
      bakedDocsMaxBytes(readOrEmpty(join(root, DOC_SIZE_SCRIPT))) ??
      bakedDocsMaxBytes(readOrEmpty(join(root, DOCS_SCRIPT))),
  };
}
