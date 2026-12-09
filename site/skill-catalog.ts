import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

/** The skills of the repository; the catalog of the guide is made from them when the site is built. */
const skills = join(import.meta.dirname, "../skills");

export const GROUPS = {
  vault: { title: "Vault skills", intro: "The skills for every vault." },
  school: {
    title: "School skills",
    intro: "The skills for pupils. They read the material of a topic in your vault, so import it with `/vault-inbox` first.",
  },
  teach: {
    title: "Teaching skills",
    intro: "The skills for teachers. They read the material of a unit in your vault, so import it with `/vault-inbox` first. Keep the data of pupils out of the vault.",
  },
} as const;

export type Group = keyof typeof GROUPS;

/** The value of a one-line `key` of the frontmatter, without its quotes. */
export function field(text: string, key: string): string | null {
  const front = /^---\n([\s\S]*?)\n---/.exec(text)?.[1] ?? "";
  const value = new RegExp(`^${key}: *(.+)$`, "m").exec(front)?.[1]?.trim();
  if (!value) return null;
  const single = /^'(.*)'$/.exec(value);
  if (single) return single[1]!.replaceAll("''", "'");
  return /^"(.*)"$/.exec(value)?.[1] ?? value;
}

/** Text of a skill as Markdown text: nothing in it is HTML or a Vue expression. */
const plain = (text: string): string =>
  text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll("{{", "&#123;&#123;");

/** The section of one skill. */
export function section(skill: string, examples: string | null): string {
  const name = field(skill, "name");
  const description = field(skill, "description");
  if (!name || !description) throw new Error("a skill without a name or a description");
  // A skill without the key names its arguments in the first line of its body.
  const hint =
    field(skill, "argument-hint") ?? /^`([^`]+)`: `\$ARGUMENTS`/m.exec(skill)?.[1] ?? null;
  return [
    `## /${name}`,
    plain(description),
    ...(hint ? [`Call: \`/${name} ${hint}\``] : []),
    ...(examples ? [examples.trim().replace(/^## /gm, "#### ")] : []),
    `Install: \`npx skills add GravionLabs/nixe --skill ${name} -y\``,
  ].join("\n\n");
}

/** The page of a group as Markdown. */
export function page(group: Group): string {
  const dir = join(skills, group);
  const read = (file: string): string | null =>
    existsSync(file) ? readFileSync(file, "utf8").replaceAll("\r\n", "\n") : null;
  const sections = readdirSync(dir)
    .sort()
    .flatMap((name) => {
      const skill = read(join(dir, name, "SKILL.md"));
      return skill === null ? [] : [section(skill, read(join(dir, name, "EXAMPLES.md")))];
    });
  const { title, intro } = GROUPS[group];
  return [`# ${title}`, `${intro} How to run one is on [Skills](/guide/skills/).`, ...sections].join(
    "\n\n",
  );
}
