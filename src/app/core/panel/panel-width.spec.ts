import { describe, expect, it } from "vitest";

import {
  DEFAULT_PANEL_WIDTH,
  DEFAULT_TOC_WIDTH,
  MAX_TOC_WIDTH,
  MIN_BOOK_WIDTH,
  MIN_TOC_WIDTH,
  clampTocWidth,
  maxTocWidth,
  sanitizeTocWidth,
  MAX_PANEL_WIDTH,
  MIN_NOTE_WIDTH,
  MIN_PANEL_WIDTH,
  SHELL_CHROME,
  OVERLAY_MARGIN,
  RAIL_WIDTH,
  clampPanelWidth,
  maxPanelWidth,
  overlaysNote,
  sanitizePanelWidth,
} from "./panel-width";

describe("panel width", () => {
  it("leaves the note at least 320px", () => {
    for (const win of [900, 1200, 1600]) {
      const width = clampPanelWidth(10_000, win, 260);
      expect(win - 260 - SHELL_CHROME - width).toBeGreaterThanOrEqual(MIN_NOTE_WIDTH);
    }
  });

  it("clamps to the minimum and the maximum", () => {
    expect(clampPanelWidth(10, 2000, 260)).toBe(MIN_PANEL_WIDTH);
    expect(clampPanelWidth(5000, 4000, 260)).toBe(MAX_PANEL_WIDTH);
    expect(maxPanelWidth(260 + SHELL_CHROME + MIN_NOTE_WIDTH + MIN_PANEL_WIDTH, 260)).toBe(
      MIN_PANEL_WIDTH,
    );
  });

  it("counts the rail next to the note and the overlaying panel", () => {
    expect(SHELL_CHROME - RAIL_WIDTH).toBe(72);
    expect(maxPanelWidth(500, 260)).toBe(500 - OVERLAY_MARGIN);
    expect(OVERLAY_MARGIN).toBeGreaterThan(RAIL_WIDTH);
  });

  it("overlays the note in a window too narrow for both", () => {
    expect(overlaysNote(1400, 260)).toBe(false);
    expect(overlaysNote(260 + SHELL_CHROME + MIN_NOTE_WIDTH + MIN_PANEL_WIDTH - 1, 260)).toBe(true);
    expect(overlaysNote(700, 260)).toBe(true);
    expect(overlaysNote(700, 0)).toBe(false);
  });

  it("keeps the stored width usable in an overlay-sized window", () => {
    expect(maxPanelWidth(600, 260)).toBe(512);
    expect(clampPanelWidth(500, 600, 260)).toBe(500);
    expect(clampPanelWidth(9999, 600, 260)).toBe(512);
    expect(clampPanelWidth(400, 200, 0)).toBe(112);
  });

  it("reads a stored width defensively", () => {
    expect(sanitizePanelWidth("x")).toBe(DEFAULT_PANEL_WIDTH);
    expect(sanitizePanelWidth(NaN)).toBe(DEFAULT_PANEL_WIDTH);
    expect(sanitizePanelWidth(1)).toBe(MIN_PANEL_WIDTH);
    expect(sanitizePanelWidth(9999)).toBe(MAX_PANEL_WIDTH);
    expect(sanitizePanelWidth(333.4)).toBe(333);
  });
});

describe("width of the table of contents", () => {
  it("clamps to the minimum and the maximum", () => {
    expect(clampTocWidth(10, 2000)).toBe(MIN_TOC_WIDTH);
    expect(clampTocWidth(5000, 2000)).toBe(MAX_TOC_WIDTH);
    expect(clampTocWidth(300.4, 2000)).toBe(300);
  });

  it("leaves the book its room, but is never narrower than the minimum", () => {
    expect(maxTocWidth(600)).toBe(600 - MIN_BOOK_WIDTH);
    expect(maxTocWidth(200)).toBe(MIN_TOC_WIDTH);
  });

  it("is not limited by a reader that is not laid out", () => {
    expect(maxTocWidth(0)).toBe(MAX_TOC_WIDTH);
  });

  it("reads the stored width defensively", () => {
    expect(sanitizeTocWidth(300)).toBe(300);
    expect(sanitizeTocWidth(1)).toBe(MIN_TOC_WIDTH);
    expect(sanitizeTocWidth(9999)).toBe(MAX_TOC_WIDTH);
    for (const bad of [undefined, null, "300", Number.NaN])
      expect(sanitizeTocWidth(bad)).toBe(DEFAULT_TOC_WIDTH);
  });
});
