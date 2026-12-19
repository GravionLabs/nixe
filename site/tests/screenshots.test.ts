import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const site = join(import.meta.dirname, "..");
const pages = readdirSync(site, { recursive: true, encoding: "utf8" }).filter(
  (f) => f.endsWith(".md") && !f.includes("node_modules") && !f.startsWith("dist"),
);

/** The `src` and `light` files of every `<Screenshot>` of a page. */
function pictures(page: string): string[] {
  const text = readFileSync(join(site, page), "utf8");
  return [...text.matchAll(/<Screenshot\b[^>]*>/g)].flatMap((tag) =>
    [...tag[0].matchAll(/\b(?:src|light)="([^"]+)"/g)].map((m) => m[1]),
  );
}

// The link check of the build sees links, not the pictures of a component: a missing file would show as a broken image.
describe("screenshots of the pages", () => {
  it("the home page shows screenshots", () => {
    expect(pictures("index.md").length).toBeGreaterThan(0);
  });

  it.each(pages)("%s names only pictures that `pnpm screenshots` wrote", (page) => {
    const missing = pictures(page).filter((f) => !existsSync(join(site, "public/screenshots", f)));
    expect(missing).toEqual([]);
  });

  it.each(pages)("%s gives every screenshot a dark and a light picture and an alt text", (page) => {
    const text = readFileSync(join(site, page), "utf8");
    for (const tag of text.match(/<Screenshot\b[^>]*>/g) ?? []) {
      expect(tag).toMatch(/\bsrc="[^"]+-dark\.png"/);
      expect(tag).toMatch(/\blight="[^"]+-light\.png"/);
      expect(tag).toMatch(/\balt="[^"]+"/);
    }
  });
});

describe("screenshots of the home hero", () => {
  it("names a light and a dark picture that `pnpm screenshots` wrote", () => {
    const hero = readFileSync(join(site, "src/components/Hero.astro"), "utf8");
    const name = /\/screenshots\/(\w[\w-]*)-\$\{theme\}\.png/.exec(hero)?.[1];
    expect(name, "the hero names a screenshot").toBeDefined();
    for (const theme of ["light", "dark"]) {
      expect(existsSync(join(site, "public/screenshots", `${name}-${theme}.png`))).toBe(true);
    }
  });
});
