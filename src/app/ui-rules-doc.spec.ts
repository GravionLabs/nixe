import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const root = resolve(__dirname, "../..");
const guide = readFileSync(resolve(root, "docs/STYLEGUIDE.md"), "utf8");
const deviations = readFileSync(resolve(root, "docs/styleguide/deviations.md"), "utf8");
const base = "node_modules/@gravionlabs/helix-ui/styleguide/STYLEGUIDE.md";

describe("docs/STYLEGUIDE.md", () => {
  it("extends the Helix base guide that the installed package ships", () => {
    expect(guide.split("\n")[0]).toBe(`Extends: ${base}`);
    expect(existsSync(resolve(root, base))).toBe(true);
  });

  it("has a reason or an open question in every row of its deviations", () => {
    // The first two table lines are the header and its separator.
    const rows = deviations
      .split("\n")
      .filter((line) => line.startsWith("|"))
      .slice(2);
    expect(rows.length).toBeGreaterThan(0);
    for (const row of rows) {
      const cells = row.split("|").slice(1, -1);
      expect(cells.map((cell) => cell.trim()).filter(Boolean), row).toHaveLength(3);
    }
  });

  it("stays within 100 lines", () => {
    expect(guide.trimEnd().split("\n").length).toBeLessThanOrEqual(100);
  });
});
