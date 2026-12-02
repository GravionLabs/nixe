import { describe, expect, it } from "vitest";

import { PDF_ZOOM_MAX, PDF_ZOOM_MIN, PDF_ZOOM_STEPS, nextPdfZoom } from "./pdf-zoom";

describe("nextPdfZoom", () => {
  it("steps through the fixed steps", () => {
    expect(nextPdfZoom(100, 1)).toBe(110);
    expect(nextPdfZoom(100, -1)).toBe(90);
  });

  it("goes to the neighbouring step from a value between two", () => {
    expect(nextPdfZoom(137, 1)).toBe(150);
    expect(nextPdfZoom(137, -1)).toBe(125);
  });

  it("stops at the limits", () => {
    expect(nextPdfZoom(PDF_ZOOM_MAX, 1)).toBeNull();
    expect(nextPdfZoom(PDF_ZOOM_MIN, -1)).toBeNull();
  });

  it("never zooms the wrong way from a width fit outside the limits", () => {
    expect(nextPdfZoom(640, 1)).toBeNull();
    expect(nextPdfZoom(640, -1)).toBe(500);
    expect(nextPdfZoom(12, -1)).toBeNull();
    expect(nextPdfZoom(12, 1)).toBe(25);
  });

  it("lists the steps in rising order", () => {
    expect([...PDF_ZOOM_STEPS].sort((a, b) => a - b)).toEqual(PDF_ZOOM_STEPS);
  });
});
