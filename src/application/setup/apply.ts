import type {
  Executors,
  Operation,
  OperationKind,
  OperationOf,
} from "../../domain/planning/plan.ts";
import { fileExecutors } from "../../infrastructure/filesystem/executors.ts";
import { gitExecutors } from "../../infrastructure/git/executors.ts";
import { githubExecutors } from "../../infrastructure/github/executors.ts";

const executors: Executors = {
  ...fileExecutors,
  ...gitExecutors,
  ...githubExecutors,
  fill: ({ agent }) => {
    throw new Error(
      `apply can't run ${agent}: the lifecycle does, because it waits for the session to end`,
    );
  },
  skip: () => {},
  warn: () => {},
};

const execute = <Kind extends OperationKind>(op: OperationOf<Kind>, root: string) =>
  executors[op.kind](op, root);

export function apply(
  root: string,
  ops: Operation[],
  onDone: (op: Operation) => unknown = () => {},
) {
  for (const op of ops) {
    execute(op, root);
    onDone(op);
  }
}
