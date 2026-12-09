import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { guideSidebar } from "../guide-sidebar";
import { field, GROUPS, page, section, type Group } from "../skill-catalog";

const site = join(import.meta.dirname, "..");
const pages = readdirSync(join(site, "guide"), { recursive: true, encoding: "utf8" })
  .map((f) => f.replaceAll("\\", "/"))
  .filter((f) => f.endsWith(".md") && !f.includes("["));

type Item = { link?: string; items?: Item[] };
const links = (items: Item[]): string[] =>
  items.flatMap((i) => [...(i.link ? [i.link] : []), ...links(i.items ?? [])]);

describe("the guide", () => {
  it("has every page in the sidebar, and no other", () => {
    const expected = [
      ...pages.map((f) => `/guide/${f.replace(/(^|\/)index\.md$/, "$1").replace(/\.md$/, "")}`),
      ...Object.keys(GROUPS).map((g) => `/guide/skills/${g}`),
    ];
    expect(links(guideSidebar).sort()).toEqual(expected.sort());
  });

  it.each(pages)("%s shows a screenshot", (file) => {
    expect(readFileSync(join(site, "guide", file), "utf8")).toContain("<Screenshot ");
  });
});

describe("the skill catalog", () => {
  it("has a section with a description for every skill of the repository", () => {
    for (const group of Object.keys(GROUPS) as Group[]) {
      const text = page(group);
      const names = readdirSync(join(site, "../skills", group));
      expect(names.length).toBeGreaterThan(0);
      for (const name of names) expect(text).toContain(`\n## /${name}\n`);
    }
  });

  it("covers every group of the repository", () => {
    expect(readdirSync(join(site, "../skills")).sort()).toEqual(Object.keys(GROUPS).sort());
  });

  it("reads quoted frontmatter", () => {
    const text = "---\na: 'it''s'\nb: \"x\"\nc: y\n---\nd: no\n";
    expect(["a", "b", "c", "d"].map((k) => field(text, k))).toEqual(["it's", "x", "y", null]);
  });

  it("makes a section of a skill, its arguments and its examples", () => {
    const skill = "---\nname: x\ndescription: 'Read <b> {{ y }}'\nargument-hint: '<URL>'\n---\n";
    const text = section(skill, "## One\n\n```\n/x a\n```\n");
    expect(text).toContain("Read &lt;b> &#123;&#123; y }}");
    expect(text).toContain("Call: `/x <URL>`");
    expect(text).toContain("#### One\n\n```\n/x a\n```");
  });

  it("takes the arguments from the body when the key is missing, and refuses a skill without text", () => {
    const skill = "---\nname: x\ndescription: d\n---\n\n`<a> [b]`: `$ARGUMENTS`\n";
    expect(section(skill, null)).toContain("Call: `/x <a> [b]`");
    expect(() => section("no frontmatter", null)).toThrow("without a name");
  });
});
