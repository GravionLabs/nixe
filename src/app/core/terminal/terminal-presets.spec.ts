import { describe, expect, it } from "vitest";

import { skillsAddPreset } from "./terminal-presets";

describe("skills install of a new vault", () => {
  it("names the skills in the id the Rust core reads", () => {
    expect(skillsAddPreset(["vault-setup", "vault-inbox"]).id).toBe(
      "skills-add:vault-setup,vault-inbox",
    );
  });
});
