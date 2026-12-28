import { describe, expect, it } from "vitest";

import type { BaseView } from "../../core/file/backend";
import { namedView, shownView } from "./base-view-choice";

const views: BaseView[] = [
  { name: "Cards", type: "cards" },
  { name: "All", type: "table" },
];

describe("shownView", () => {
  it("takes the first table view without a choice, null without a view", () => {
    expect(shownView(views, null)).toBe(1);
    expect(shownView([], null)).toBeNull();
  });

  it("follows the chosen view by its name when it moved", () => {
    expect(shownView(views, { index: 0, name: "All" })).toBe(1);
  });
});

describe("namedView", () => {
  it("falls back to a name that differs in case only", () => {
    expect(namedView(views, "cards")).toBe(0);
    expect(namedView(views, "none")).toBeNull();
  });
});
