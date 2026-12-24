import { EditorState } from "@codemirror/state";
import { describe, expect, it } from "vitest";

import { headingLineOfCursor, selectionOf } from "./view-queries";

const doc = "intro\n# One\ntext";

describe("selectionOf", () => {
  it("gives the selected text with its offsets", () => {
    const state = EditorState.create({ doc, selection: { anchor: 8, head: 11 } });
    expect(selectionOf(state)).toEqual({ start: 8, end: 11, text: "One" });
  });

  it("is null without a selection", () => {
    expect(selectionOf(EditorState.create({ doc }))).toBeNull();
  });
});

describe("headingLineOfCursor", () => {
  it("gives the line of the heading above the cursor, null before the first one", () => {
    const at = (anchor: number) => EditorState.create({ doc, selection: { anchor } });
    expect(headingLineOfCursor(at(doc.length))).toBe(2);
    expect(headingLineOfCursor(at(0))).toBeNull();
  });
});
