import { describe, expect, it } from "vitest";
import { agentCommand } from "../src/domain/planning/agents.ts";

const session = {
  agent: "claude",
  interactive: true,
  commit: { branch: "main", isFirst: true },
} as const;

describe("agentCommand", () => {
  it.each([
    ["a new repo", session.commit, "it makes the first commit on main"],
    [
      "a repo with history and --commit",
      { branch: "feat/x", isFirst: false },
      "it commits the setup on feat/x",
    ],
    [
      "a repo with history and --commit-branch",
      { branch: "chore/init-bruv", newBranchFrom: "main", isFirst: false },
      "it creates the branch chore/init-bruv and commits the setup on it",
    ],
    ["a repo with history", undefined, "it shows the developer a command"],
  ])("tells an interactive agent in %s to leave the commit to init-bruv", (_, commit, next) => {
    const [cmd, prompt] = agentCommand({ ...session, commit });
    expect(cmd).toBe("claude");
    expect(prompt).toContain(next);
    expect(prompt).toContain("don't stage, commit or push anything");
    expect(prompt).toContain("ask the developer to quit this session");
    expect(prompt).not.toMatch(/git (add|commit|push|switch)/);
  });

  it("runs a headless agent without a session to answer in", () => {
    expect(agentCommand({ ...session, interactive: false }).slice(0, 2)).toEqual(["claude", "-p"]);
  });

  it.each([true, false])(
    "ends the prompt with the developer's context, in the same argument (interactive: %s)",
    (interactive) => {
      const plain = agentCommand({ ...session, interactive });
      const withContext = agentCommand({
        ...session,
        interactive,
        context: "Only finance uses it.",
      });
      expect(withContext).toHaveLength(plain.length);
      expect(withContext.at(-1)).toMatch(/from the developer[^]*\n\nOnly finance uses it\.$/);
      expect(withContext.at(-1)!.startsWith(plain.at(-1)!)).toBe(true);
    },
  );
});
