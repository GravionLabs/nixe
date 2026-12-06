import { describe, expect, it } from "vitest";

import { TERMINAL_ICON_PATHS } from "./terminal-icons";
import {
  SKILLS_UPDATE_PRESET,
  TERMINAL_PRESETS,
  VAULT_SETUP_PRESET,
  skillsAddPreset,
} from "./terminal-presets";

describe("skills install of a new vault", () => {
  it("names the skills in the id the Rust core reads", () => {
    expect(skillsAddPreset(["vault-setup", "vault-inbox"]).id).toBe(
      "skills-add:vault-setup,vault-inbox",
    );
  });
});

describe("icons of the agent presets", () => {
  it("gives every agent of the toolbar an icon of the terminal icons", () => {
    for (const preset of TERMINAL_PRESETS) {
      expect(preset.icon, preset.id).toBeDefined();
      expect(TERMINAL_ICON_PATHS[preset.icon!], preset.id).toBeDefined();
    }
  });

  it("shows Claude as asterisk and Copilot as plane", () => {
    expect(TERMINAL_PRESETS.map((p) => [p.id, p.icon])).toEqual([
      ["claude", "asterisk"],
      ["copilot", "plane"],
    ]);
  });

  it("gives the presets that Claude runs the icon of Claude", () => {
    expect(SKILLS_UPDATE_PRESET.icon).toBe("asterisk");
    expect(VAULT_SETUP_PRESET.icon).toBe("asterisk");
  });

  it("gives no icon to a shell preset", () => {
    expect(skillsAddPreset(["vault-setup"]).icon).toBeUndefined();
  });
});
