// The skills of the demo vault (#1120): fixed data, like the demo scripts.
import type { SkillAgentInfo, SkillInfo } from "../../app/core/file/backend";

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

/** The agents for skills of the demo (#1122). */
export const DEMO_SKILL_AGENTS: SkillAgentInfo[] = [
  {
    id: "claude",
    label: "Claude Code",
    program: "claude",
    installHint: "",
    skillPrefix: "/",
    available: true,
  },
  {
    id: "codex",
    label: "Codex CLI",
    program: "codex",
    installHint: "",
    skillPrefix: "$",
    available: false,
  },
];

/** The `EXAMPLES.md` of the demo skill `vault` (#1124), by vault-relative path. */
export const DEMO_EXAMPLES: Record<string, string> = {
  ".agents/skills/vault/EXAMPLES.md": [
    "## Set up a vault",
    "",
    "```",
    "/vault setup",
    "```",
    "",
    "Creates the folders and the notes a vault needs.",
    "",
    "## Update the skills",
    "",
    "```",
    "/vault update",
    "```",
    "",
    "Brings the vault skills to the current version.",
    "",
  ].join("\n"),
};
