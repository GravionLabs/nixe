import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

import { overridesCss } from "./app/core/appearance/appearance-core";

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

describe("mobile labels and zoom (#153)", () => {
  const px = (css: string, name: string) =>
    Number(new RegExp(`${name}:\\s*(\\d+)px`).exec(css)?.[1]);

  it("raises every label token of the components to at least 15px and keeps the desktop ones", () => {
    const desktop = styles.slice(0, styles.indexOf(":root.nixe-mobile"));
    for (const name of ["--nixe-label-size-xs", "--nixe-label-size", "--nixe-label-size-md"]) {
      expect(px(mobile, name)).toBeGreaterThanOrEqual(15);
      expect(px(desktop, name)).toBeLessThan(15);
    }
  });

  it("leaves no component with a hard-coded label size below 15px", () => {
    const files = [
      "app/features/bookmarks/bookmarks.component.ts",
      "app/features/conflict-bar/conflict-bar.component.ts",
      "app/shared/panel/empty-state.component.ts",
      "app/features/palette/key-hints.component.ts",
      "app/shared/diff/diff.component.ts",
    ];
    for (const f of files) {
      const src = readFileSync(resolve(__dirname, f), "utf8");
      expect(src, f).not.toMatch(/font-size:\s*\d+px/);
    }
  });

  it("scales the note text from the larger base: the editor size is the token times the zoom", () => {
    const src = readFileSync(
      resolve(__dirname, "app/features/editor/editor-extensions.ts"),
      "utf8",
    );
    expect(src).toContain("calc(var(--nixe-note-font-size, 14px) * ${zoomPercent / 100})");
    expect(px(mobile, "--nixe-note-font-size") * 1.5).toBe(25.5);
  });
});

describe("mobile note margins (#1401)", () => {
  const rule = /:root\.nixe-mobile \{([^}]*)\}/.exec(styles)?.[1] ?? "";

  it("overrides the content tokens of a note", () => {
    expect(rule).toContain("--nixe-content-padding-x: 16px;");
    expect(rule).toContain("--nixe-content-width: 46rem;");
  });

  it("keeps the desktop values and the margins of a book", () => {
    const desktop = styles.slice(0, styles.indexOf(":root.nixe-mobile"));
    expect(desktop).toContain("--nixe-content-padding-x: 40px;");
    expect(desktop).toContain("--nixe-content-width: 980px;");
    expect(desktop).not.toContain("--nixe-book-padding-x");
    expect(rule).toContain("--nixe-book-padding-x: 40px;");
  });

  it("lays the fold gutter of the editor into the padding", () => {
    expect(mobile).toMatch(/\.cm-gutters \{\s*margin-inline-end: -16px;/);
    expect(mobile).toMatch(/\.cm-foldGutter \{\s*width: 16px;/);
  });

  it("removes the frame of the app shell", () => {
    expect(rule).toContain("--helix-panel-gap: 0px;");
    expect(mobile).toMatch(
      /:root\.nixe-mobile \.hx-app-shell-content \{\s*border: 0;\s*border-radius: 0;/,
    );
  });
});

describe("settings in the mobile layout (#1427)", () => {
  it("writes every token the mobile rule sets too with a selector that outranks it", () => {
    const rule = /:root\.nixe-mobile \{([^}]*)\}/.exec(styles)?.[1] ?? "";
    const css = overridesCss("#112233", "Inter", "monospace", 22, true, false);
    const shared = [...css.matchAll(/([^{}]+)\{([^}]*)\}/g)].flatMap(([, selector, decl]) =>
      decl
        .split(";")
        .map((d) => d.split(":")[0])
        .filter((token) => rule.includes(`${token}:`))
        .map((token) => `${selector} ${token}`),
    );
    expect(shared).toEqual([
      ":root:root:root --nixe-note-font-size",
      ":root:root:root --nixe-content-width",
    ]);
  });
});
