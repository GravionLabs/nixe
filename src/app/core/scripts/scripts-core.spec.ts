import { describe, expect, it } from "vitest";

import { findSelection, replaceSelection, touchesScripts } from "./scripts-core";

const sel = (text: string, part: string, from = 0) => {
  const start = text.indexOf(part, from);
  return { start, end: start + part.length, text: part };
};

describe("replaceSelection", () => {
  const before = "# Title\n\nold words\n\nend\n";
  const selection = sel(before, "old words");

  it("replaces the unchanged selection", () => {
    expect(replaceSelection(before, selection, before, "new")).toBe("# Title\n\nnew\n\nend\n");
  });

  it("finds it where typing above and below moved it", () => {
    const now = "# A longer title\n\nold words\n\nend, and more\n";
    expect(replaceSelection(before, selection, now, "new")).toBe(
      "# A longer title\n\nnew\n\nend, and more\n",
    );
  });

  it("refuses a changed selection", () => {
    expect(replaceSelection(before, selection, "# Title\n\nold word\n\nend\n", "new")).toBeNull();
  });

  it("takes the selected one of two equal texts while the text before it is as it was", () => {
    const twice = "a x b x c";
    const second = sel(twice, "x", 4);
    expect(replaceSelection(twice, second, "a x b x c!", "y")).toBe("a x b y c!");
  });

  it("refuses when it cannot tell two equal texts apart", () => {
    const twice = "a x b x c";
    expect(findSelection(twice, sel(twice, "x", 4), "! a x b x c !")).toBeNull();
  });

  it("refuses an empty selection", () => {
    expect(findSelection("a", { start: 0, end: 0, text: "" }, "a")).toBeNull();
  });
});

describe("touchesScripts", () => {
  it("knows the paths that change the list", () => {
    expect(touchesScripts(".agents/scripts/a.md")).toBe(true);
    expect(touchesScripts(".agents/scripts")).toBe(true);
    expect(touchesScripts(".agents")).toBe(true);
    expect(touchesScripts(".agents/skills/a.md")).toBe(false);
    expect(touchesScripts("notes/.agents/scripts/a.md")).toBe(false);
  });
});
