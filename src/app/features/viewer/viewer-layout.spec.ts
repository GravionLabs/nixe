import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const viewer = readFileSync(resolve(__dirname, "viewer.component.css"), "utf8");
const editor = readFileSync(resolve(__dirname, "../editor/editor-extensions.ts"), "utf8");

describe("note layout", () => {
  it("centers the viewer content with a rule that outranks the github markdown margin", () => {
    const rule = viewer.match(/:host article\.markdown-body\s*\{([^}]*)\}/)?.[1] ?? "";
    expect(rule).toContain("margin: 0 auto");
    expect(rule).toContain("max-width: var(--nixe-content-width, 980px)");
    expect(rule).toContain("box-sizing: border-box");
  });

  it("has no media query of its own: the content tokens are the one source (#1401)", () => {
    expect(viewer).not.toContain("@media");
  });

  it("keeps the side padding of the mobile layout outside the zoomed article", () => {
    const template = readFileSync(resolve(__dirname, "viewer.component.html"), "utf8");
    expect(template).toMatch(/<div class="note-page">\s*<article/);
    expect(viewer).toMatch(
      /:host-context\(\.nixe-mobile\) \.note-page \{[^}]*max-width: var\(--nixe-content-width, 980px\);\s*margin: 0 auto;\s*padding-inline: var\(--nixe-content-padding-x, 40px\);/,
    );
    expect(viewer).toMatch(
      /:host-context\(\.nixe-mobile\) article\.markdown-body \{\s*max-width: none;\s*padding-inline: 0;/,
    );
  });

  it("uses the same width and centering in the editor", () => {
    expect(editor).toMatch(
      /"\.cm-content": \{[^}]*maxWidth: "var\(--nixe-content-width, 980px\)",\s*margin: "0 auto"/,
    );
  });

  it("draws a link highlight with theme tokens only, no literal radius", () => {
    const rule = viewer.match(/\.markdown-body mark\.nixe-highlight\s*\{([^}]*)\}/)?.[1] ?? "";
    expect(rule).toContain("border-radius: var(--h-border-radius-xs)");
    expect(rule).not.toMatch(/\d+px/);
  });
});
