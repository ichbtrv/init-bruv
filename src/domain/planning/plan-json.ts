import { createHash } from "node:crypto";
import { withoutLogins } from "../references/same-source.ts";
import type { Operation, Plan } from "./plan.ts";

const PLAN_FORMAT_VERSION = 1;

const sha256 = (content: string | Uint8Array) => createHash("sha256").update(content).digest("hex");

function describe(op: Exclude<Operation, { kind: "warn" }>) {
  const as = (target: string) => ({ kind: op.kind, target, owner: op.owner });
  switch (op.kind) {
    case "git-init":
      return { ...as("."), branch: op.branch };
    case "git-branch":
      return as(op.branch);
    case "git-config":
      return { ...as(op.key), value: op.value };
    case "create":
      return {
        ...as(op.path),
        sha256: sha256(op.content),
        executable: op.executable ?? false,
        ...(op.source !== undefined && { source: op.source }),
      };
    case "update":
      return { ...as(op.path), sha256: sha256(op.content), executable: true };
    case "link":
      return { ...as(op.path), linkTo: op.target };
    case "skip":
      return { ...as(op.path), reason: op.reason };
    case "fill":
      return { ...as(op.agent), hasContext: op.context !== undefined };
    case "git-commit":
      return {
        ...as(op.branch),
        ...(op.newBranchFrom !== undefined && { newBranchFrom: op.newBranchFrom }),
        message: op.message,
        paths: op.paths,
      };
    case "github-repo":
      return { ...as(op.name), description: op.description, push: op.push };
    case "github-labels":
      return { ...as(op.repo), labels: op.labels.map(({ name }) => name) };
  }
}

export function formatPlanJson({ ops, stagedConflicts, linkConflicts, commitConflicts }: Plan) {
  const document = {
    formatVersion: PLAN_FORMAT_VERSION,
    operations: ops.flatMap((op) => (op.kind === "warn" ? [] : [describe(op)])),
    notes: ops.flatMap((op) => (op.kind === "warn" ? [op.message] : [])),
    stagedConflicts,
    linkConflicts,
    commitConflicts,
  };
  return JSON.stringify(
    document,
    (_, value: unknown) => (typeof value === "string" ? withoutLogins(value) : value),
    2,
  );
}
