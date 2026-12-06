import { describe, expect, it } from "vitest";

import type { SkillAgentInfo } from "../file/backend";
import { DEFAULT_SKILL_AGENT, sanitizeSkillAgent, skillCall } from "./skills-core";

const agent = (id: string, skillPrefix: string): SkillAgentInfo => ({
  id,
  label: id,
  program: id,
  installHint: "",
  skillPrefix,
  available: true,
});

describe("skillCall", () => {
  const agents = [agent("claude", "/"), agent("codex", "$")];

  it("uses the syntax of the chosen agent", () => {
    expect(skillCall(agents, "claude", "vault-clip")).toBe("/vault-clip ");
    expect(skillCall(agents, "codex", "vault-clip")).toBe("$vault-clip ");
  });

  it("uses a slash while the table is not read or lacks the agent", () => {
    expect(skillCall([], "codex", "x")).toBe("/x ");
    expect(skillCall(agents, "gone", "x")).toBe("/x ");
  });
});

describe("sanitizeSkillAgent", () => {
  it("keeps an id and falls back to claude", () => {
    expect(sanitizeSkillAgent("opencode")).toBe("opencode");
    expect(sanitizeSkillAgent("rm -rf")).toBe(DEFAULT_SKILL_AGENT);
    expect(sanitizeSkillAgent(undefined)).toBe(DEFAULT_SKILL_AGENT);
  });
});
