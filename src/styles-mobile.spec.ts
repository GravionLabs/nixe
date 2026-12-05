import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const styles = readFileSync(resolve(__dirname, "styles.scss"), "utf8");
const mobile = styles.slice(styles.indexOf(":root.nixe-mobile"));

describe("mobile override (#153)", () => {
  it("floors buttons, list rows and tabs at 44px", () => {
    expect(mobile).toMatch(
      /\.hx-button,\s*\.hx-list-row,\s*\.hx-tab-bar-tab\s*\{[^}]*min-height:\s*2\.75rem[^}]*min-width:\s*2\.75rem/,
    );
    expect(mobile).toContain("--nixe-row-height: 2.75rem");
  });

  it("sets the text inputs to at least 16px and uses only tokens that exist in Helix", () => {
    expect(mobile).toContain("--h-form-field-sm-font-size: 16px");
    expect(mobile).not.toContain("--h-form-field-font-size");
  });

  it("raises the note text to 17px", () => {
    expect(mobile).toContain("--nixe-note-font-size: 17px");
  });
});
