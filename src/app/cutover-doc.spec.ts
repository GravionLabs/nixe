import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const root = resolve(__dirname, "../..");
const doc = readFileSync(resolve(root, "docs/cutover.md"), "utf8");

describe("docs/cutover.md", () => {
  it.each([
    "Capture",
    "Daily note",
    "Template",
    "Link",
    "Rename",
    "Search",
    "Attach an image",
    "Sync",
  ])("lists the %s workflow with a check box", (workflow) => {
    expect(doc).toMatch(new RegExp(`^\\| ${workflow} \\|.*\\| \\[[ x]\\] \\|$`, "m"));
  });

  it("explains the week, the git diff check and when the cutover is done", () => {
    expect(doc).toContain("git diff");
    expect(doc).toContain(".obsidian/");
    expect(doc).toContain("no blocking gap is open");
  });

  it("takes the daily notes and templates from .nixe/config.json and keeps .obsidian/ untouched", () => {
    expect(doc).toContain("`.nixe/config.json` (`daily`)");
    expect(doc).toContain("imported from `.obsidian/`");
    expect(doc).toContain("Nixe never writes `.obsidian/`");
    expect(doc).toContain("(adr/0007-vault-configuration-in-nixe.md)");
    expect(doc).not.toContain("come from `.obsidian/daily-notes.json`");
  });

  it("does not call a closed gap open", () => {
    expect(doc).toContain("are all closed");
    expect(doc).not.toContain("stay open");
  });

  it("is linked from the docs map and links only to existing files", () => {
    const readme = readFileSync(resolve(root, "docs/README.md"), "utf8");
    expect(readme).toContain("(cutover.md)");
    expect(readme).toContain("(adr/0007-vault-configuration-in-nixe.md)");
    expect(readme).toContain(".nixe/config.json");
    for (const [, target] of doc.matchAll(/\]\(([^)#:]+\.md)\)/g)) {
      expect(existsSync(resolve(root, "docs", target)), target).toBe(true);
    }
  });
});
