import { describe, expect, it } from "vitest";

import { visibleCount } from "./toolbar-commands";

describe("visibleCount", () => {
  const widths = [32, 32, 32, 32];

  it("keeps all buttons while they fit, also exactly", () => {
    expect(visibleCount(500, widths)).toBe(4);
    expect(visibleCount(128, widths)).toBe(4);
  });

  it("drops buttons from the end, one per width", () => {
    expect(visibleCount(127.5, widths)).toBe(3);
    expect(visibleCount(96, widths)).toBe(3);
    expect(visibleCount(32, widths)).toBe(1);
    expect(visibleCount(31, widths)).toBe(0);
  });

  it("is zero without room and for an empty list", () => {
    expect(visibleCount(-100, widths)).toBe(0);
    expect(visibleCount(100, [])).toBe(0);
  });

  it("lets no later, narrower button overtake one that does not fit", () => {
    expect(visibleCount(50, [32, 32, 8])).toBe(1);
  });
});
