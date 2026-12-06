import type { SkillAgentInfo, SkillInfo } from "../file/backend";

/** The folders of the skills, relative to the vault root (`skills_list`). */
export const SKILL_FOLDERS = [".agents/skills", ".claude/skills"] as const;

/** The lock file of the installed skills. */
export const SKILLS_LOCK_FILE = "skills-lock.json";

/** True for a changed path that can change the list of skills. */
export function touchesSkills(path: string): boolean {
  return (
    path === ".agents" ||
    path === ".claude" ||
    path === SKILLS_LOCK_FILE ||
    SKILL_FOLDERS.some((folder) => path === folder || path.startsWith(`${folder}/`))
  );
}

/** The skills whose call or description holds `query`; every skill for an empty query. */
export function filterSkills(skills: readonly SkillInfo[], query: string): SkillInfo[] {
  const needle = query.trim().toLowerCase();
  if (needle === "") return [...skills];
  return skills.filter(
    (s) =>
      s.name.toLowerCase().includes(needle) ||
      `/${s.name}`.toLowerCase().includes(needle) ||
      (s.description ?? "").toLowerCase().includes(needle),
  );
}

/** The agent that runs skills until the user picks another; its id is in the table of the core (`skills.rs`). */
export const DEFAULT_SKILL_AGENT = "claude";

/** A stored agent id: a short lowercase id, else the default. The table of the core decides what exists. */
export function sanitizeSkillAgent(value: unknown): string {
  return typeof value === "string" && /^[a-z0-9-]{1,32}$/.test(value) ? value : DEFAULT_SKILL_AGENT;
}

/** The reference to a skill in the syntax of `agent` (`/name ` or `$name `); `/` while the table is not read or lacks the agent. */
export function skillCall(
  agents: readonly SkillAgentInfo[],
  agent: string,
  name: string,
): string {
  const prefix = agents.find((a) => a.id === agent)?.skillPrefix ?? "/";
  return `${prefix}${name} `;
}
