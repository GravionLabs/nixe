import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const root = resolve(__dirname, "../..");
const adrPath = "docs/adr/0016-i18n-with-angular-localize-and-translations-at-startup.md";
const doc = readFileSync(resolve(root, adrPath), "utf8");

describe("docs/adr/0016 (i18n)", () => {
  it("is an Accepted ADR", () => {
    expect(doc).toMatch(/^# ADR 0016: /m);
    expect(doc).toContain("- Status: Accepted (owner, 2026-12-19)");
  });

  it("records the decision: @angular/localize, English source, translations at startup, restart to change", () => {
    expect(doc).toContain("`@angular/localize`");
    expect(doc).toMatch(/English/);
    expect(doc).toMatch(/at startup/);
    expect(doc).toMatch(/restart/);
  });

  it("records the alternatives Transloco, an own signal-based catalog and one build per language", () => {
    expect(doc).toContain("Transloco");
    expect(doc).toMatch(/signal-based catalog/);
    expect(doc).toMatch(/one build per language/i);
  });

  it("is linked from the docs map and links only to existing files", () => {
    const readme = readFileSync(resolve(root, "docs/README.md"), "utf8");
    expect(readme).toContain(
      "(adr/0016-i18n-with-angular-localize-and-translations-at-startup.md)",
    );
    for (const [, target] of doc.matchAll(/\]\(([^)#:]+\.md)\)/g)) {
      expect(existsSync(resolve(root, "docs/adr", target)), target).toBe(true);
    }
  });
});
