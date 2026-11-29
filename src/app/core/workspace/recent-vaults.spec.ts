import { describe, expect, it } from "vitest";

import {
  addRecent,
  pruneStates,
  removeRecent,
  sanitizeRecent,
  sanitizeStates,
} from "./recent-vaults";

describe("recent vaults", () => {
  it("puts the newest first and moves a reopened vault to the front", () => {
    expect(addRecent(["/a", "/b"], "/c")).toEqual(["/c", "/a", "/b"]);
    expect(addRecent(["/a", "/b", "/c"], "/c")).toEqual(["/c", "/a", "/b"]);
  });

  it("keeps the last five", () => {
    const list = ["/1", "/2", "/3", "/4", "/5"];
    expect(addRecent(list, "/6")).toEqual(["/6", "/1", "/2", "/3", "/4"]);
  });

  it("removes a vault", () => {
    expect(removeRecent(["/a", "/b"], "/a")).toEqual(["/b"]);
    expect(removeRecent(["/a"], "/x")).toEqual(["/a"]);
  });

  it("prunes the states of vaults that left the list", () => {
    const state = { note: null, sidebar: true, backlinks: false, outline: false };
    expect(pruneStates({ "/a": state, "/b": state }, ["/b"])).toEqual({ "/b": state });
  });

  it("sanitizes stored data", () => {
    expect(sanitizeRecent(["/a", 3, "/a", "", "/b"])).toEqual(["/a", "/b"]);
    expect(sanitizeRecent("nope")).toEqual([]);
    expect(sanitizeRecent(["/1", "/2", "/3", "/4", "/5", "/6"])).toHaveLength(5);
    expect(sanitizeStates(null)).toEqual({});
    expect(sanitizeStates({ "/a": { note: "/a/x.md", outline: true }, "/b": 4 })).toEqual({
      "/a": { note: "/a/x.md", sidebar: true, backlinks: false, outline: true },
    });
  });
});

describe("sanitizeStates layout", () => {
  const tab = {
    view: null,
    path: "/a/x.md",
    history: [{ path: "/a/x.md", line: 5, anchor: null }],
    index: 0,
    editing: true,
    line: 2,
    preview: false,
  };

  it("keeps the stored tabs of a vault", () => {
    const layout = { panes: [{ tabs: [tab], active: 0 }], focused: 0, ratio: 0.5 };
    expect(sanitizeStates({ "/a": { note: "/a/x.md", layout } })["/a"].layout).toEqual(layout);
  });

  it("leaves a broken layout out and reads states without one", () => {
    const states = sanitizeStates({
      "/a": { note: null, layout: { panes: 5 } },
      "/b": { note: null },
    });
    expect(states["/a"].layout).toBeUndefined();
    expect(states["/b"].layout).toBeUndefined();
  });
});

describe("panelWidth in a vault state", () => {
  it("is kept when valid and clamped or dropped otherwise", () => {
    const out = sanitizeStates({
      "/a": { panelWidth: 400 },
      "/b": { panelWidth: 5 },
      "/c": { panelWidth: "x" },
      "/d": {},
    });
    expect(out["/a"]!.panelWidth).toBe(400);
    expect(out["/b"]!.panelWidth).toBe(180);
    expect(out["/c"]!.panelWidth).toBeUndefined();
    expect(out["/d"]!.panelWidth).toBeUndefined();
  });
});

describe("the table of contents in a vault state", () => {
  it("keeps the width within its limits and the visibility, and ignores other types", () => {
    const out = sanitizeStates({
      "/a": { epubTocWidth: 300, epubTocVisible: false, linksNavWidth: 5000 },
      "/b": { epubTocWidth: 5, epubTocVisible: "no" },
      "/c": { epubTocWidth: "x" },
    });

    expect(out["/a"]).toMatchObject({ epubTocWidth: 300, epubTocVisible: false });
    expect(out["/a"]!.linksNavWidth).toBe(480);
    expect(out["/b"]!.epubTocWidth).toBe(140);
    expect(out["/b"]!.epubTocVisible).toBeUndefined();
    expect(out["/c"]!.epubTocWidth).toBeUndefined();
  });
});
