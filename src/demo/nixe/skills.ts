// The skills of the demo vault (#1120): fixed data, like the demo scripts.
import type { SkillInfo } from "../../app/core/file/backend";

export const DEMO_SKILLS: SkillInfo[] = [
  {
    name: "vault",
    description: "Set up and maintain the vault",
    argumentHint: "[setup|update]",
    source: "GravionLabs/nixe",
    file: ".agents/skills/vault/SKILL.md",
    examples: ".agents/skills/vault/EXAMPLES.md",
    error: null,
  },
  {
    name: "weekly-notes",
    description: "Collect the notes of the week",
    argumentHint: null,
    source: null,
    file: ".claude/skills/weekly-notes/SKILL.md",
    examples: null,
    error: null,
  },
];
