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

  it("keeps the padding of a narrow pane", () => {
    expect(viewer).toMatch(
      /@media \(max-width: 700px\)[\s\S]*article\.markdown-body\s*\{\s*padding: var\(--h-space-5\) var\(--h-space-4\) 60px/,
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
