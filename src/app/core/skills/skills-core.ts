import type { SkillInfo } from "../file/backend";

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
