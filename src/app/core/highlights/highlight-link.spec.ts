import { describe, expect, it } from "vitest";

import { highlightIdOf } from "./highlight-link";

describe("highlightIdOf", () => {
  const id = "20261202T101500Z-0a1b2c";

  it("reads the id of a passage link fragment, with or without the #", () => {
    expect(highlightIdOf(`highlight=${id}`)).toBe(id);
    expect(highlightIdOf(`#highlight=${id}`)).toBe(id);
  });

  it("is null for a heading, a block id, a malformed id and nothing", () => {
    expect(highlightIdOf("Chapter 1")).toBeNull();
    expect(highlightIdOf("^block")).toBeNull();
    expect(highlightIdOf("highlight=../x")).toBeNull();
    expect(highlightIdOf(`highlight=${id}/x`)).toBeNull();
    expect(highlightIdOf(null)).toBeNull();
    expect(highlightIdOf("")).toBeNull();
  });
});
