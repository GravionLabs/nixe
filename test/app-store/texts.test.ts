import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

// The texts of the App Store product page (#1295): one file per field of App Store Connect, with
// the limits of https://developer.apple.com/help/app-store-connect/reference/app-information/platform-version-information/.
const dir = join(import.meta.dirname, "../../docs/app-store/en-US");
const read = (name: string) => readFileSync(join(dir, `${name}.txt`), "utf8").replace(/\n$/, "");
const bytes = (text: string) => Buffer.byteLength(text, "utf8");

const FIELDS = [
  "promotional_text",
  "description",
  "keywords",
  "support_url",
  "marketing_url",
  "privacy_policy_url",
  "copyright",
  "review_notes",
  "claim",
];

describe("the App Store texts", () => {
  it("have one file per field, and no other", () => {
    expect(
      readdirSync(dir)
        .filter((f) => f.endsWith(".txt"))
        .sort(),
    ).toEqual(FIELDS.map((f) => `${f}.txt`).sort());
  });

  it.each(FIELDS)("%s is one block of text without trailing blanks", (field) => {
    const text = read(field);
    expect(text.trim()).toBe(text);
    expect(text.length).toBeGreaterThan(0);
  });

  it("keeps the promotional text to 170 characters", () => {
    expect([...read("promotional_text")].length).toBeLessThanOrEqual(170);
  });

  it("keeps the description to 4000 characters, without HTML", () => {
    const text = read("description");
    expect([...text].length).toBeLessThanOrEqual(4000);
    expect(text).not.toMatch(/<\/?[a-z][^>]*>/i);
  });

  it("keeps the keywords to 100 bytes, comma-separated, each longer than two characters", () => {
    const text = read("keywords");
    expect(bytes(text)).toBeLessThanOrEqual(100);
    const words = text.split(",");
    expect(words.every((w) => w === w.trim() && w.length > 2)).toBe(true);
    expect(new Set(words).size).toBe(words.length);
  });

  it.each(["support_url", "marketing_url", "privacy_policy_url"])(
    "%s is an https address on the site of Nixe",
    (field) => {
      expect(read(field)).toMatch(/^https:\/\/gravionlabs\.github\.io\/nixe\/\S*$/);
    },
  );

  it("names the year and GravionLabs in the copyright", () => {
    expect(read("copyright")).toMatch(/^\d{4} GravionLabs$/);
  });

  it("keeps the review notes to 4000 bytes and names a vault to clone without an account", () => {
    const text = read("review_notes");
    expect(bytes(text)).toBeLessThanOrEqual(4000);
    expect(text).toContain("https://github.com/GravionLabs/nixe-demo-vault");
  });

  it("keeps the claim of the header image to 40 characters", () => {
    expect([...read("claim")].length).toBeLessThanOrEqual(40);
  });

  // The iPhone app has no terminal, agent scripts, skills or web tabs (site/guide/iphone.md).
  it.each(["promotional_text", "claim", "keywords", "review_notes"])(
    "%s names no desktop-only feature",
    (field) => {
      expect(read(field)).not.toMatch(/terminal|agent script|skill|web tab|mcp/i);
    },
  );

  it("names desktop-only features in the description only as a feature of the desktop", () => {
    const paragraphs = read("description").split("\n\n");
    const desktopOnly = paragraphs.filter((p) =>
      /terminal|agent script|skill|web tab|mcp/i.test(p),
    );
    expect(desktopOnly.every((p) => /macOS, Windows and Linux/.test(p))).toBe(true);
  });
});
