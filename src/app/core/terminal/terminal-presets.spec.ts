import { describe, expect, it } from "vitest";

import { TERMINAL_ICON_PATHS } from "./terminal-icons";
import {
  SKILLS_UPDATE_PRESET,
  TERMINAL_PRESETS,
  VAULT_SETUP_PRESET,
  firstTabPreset,
  skillsAddPreset,
} from "./terminal-presets";

describe("the agent of the first tab (#1361)", () => {
  it("is the setting, else the first installed preset, else the shell", () => {
    expect(firstTabPreset("copilot", new Set(["claude", "copilot"]))?.id).toBe("copilot");
    expect(firstTabPreset("claude", new Set(["copilot"]))?.id).toBe("copilot");
    expect(firstTabPreset("copilot", new Set(["claude"]))?.id).toBe("claude");
    expect(firstTabPreset("claude", new Set())).toBeNull();
    // Only the presets of the toolbar count.
    expect(firstTabPreset("skills-update", new Set(["skills-update"]))).toBeNull();
  });
});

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

describe("the texts of a preset", () => {
  it("are read when asked, so a translation loaded at startup applies", () => {
    expect(TERMINAL_PRESETS.map((p) => [p.title, p.commandTitle])).toEqual([
      ["Claude", "Open Claude in the vault"],
      ["Copilot", "Open Copilot in the vault"],
    ]);
    expect(SKILLS_UPDATE_PRESET.title).toBe("Skills update");
    expect(Object.getOwnPropertyDescriptor(SKILLS_UPDATE_PRESET, "title")?.get).toBeTypeOf(
      "function",
    );
  });
});
