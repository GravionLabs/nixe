import { describe, expect, it } from "vitest";

import { noteStart, sameStart, startName } from "./mind-map-start";

const roots = [
  { path: "/v", name: "v" },
  { path: "/w", name: "w" },
  { path: "/v/inner", name: "inner" },
];

describe("noteStart", () => {
  it("names the root of the note, the deepest one when roots are nested", () => {
    expect(noteStart("/w/a/b.md", roots)).toEqual({ note: { root: "/w", path: "a/b.md" } });
    expect(noteStart("/v/inner/c.md", roots)).toEqual({
      note: { root: "/v/inner", path: "c.md" },
    });
  });

  it("is null for a file that is no note of a root", () => {
    expect(noteStart("/other/a.md", roots)).toBeNull();
    expect(noteStart("/v/a.pdf", roots)).toBeNull();
  });
});

describe("sameStart and startName", () => {
  it("compare and name notes and queries", () => {
    const note = { note: { root: "/v", path: "d/Plan.md" } };
    expect(sameStart(note, { note: { root: "/v", path: "d/Plan.md" } })).toBe(true);
    expect(sameStart(note, { note: { root: "/w", path: "d/Plan.md" } })).toBe(false);
    expect(sameStart({ query: "a" }, { query: "a" })).toBe(true);
    expect(sameStart({ query: "a" }, note)).toBe(false);
    expect(sameStart(null, note)).toBe(false);
    expect([startName(note), startName({ query: "tag:#x" })]).toEqual(["Plan", "tag:#x"]);
  });
});
