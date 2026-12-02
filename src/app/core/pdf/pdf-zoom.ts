/** The zoom levels of the PDF tab in percent (100 is the size of the page); the ends are the limits. */
export const PDF_ZOOM_STEPS: readonly number[] = [
  25, 33, 50, 67, 75, 90, 100, 110, 125, 150, 175, 200, 250, 300, 400, 500,
];

export const PDF_ZOOM_MIN = PDF_ZOOM_STEPS[0];
export const PDF_ZOOM_MAX = PDF_ZOOM_STEPS.at(-1)!;

/**
 * The step after `current` (percent, any value: *Fit width* lies between the steps) in `direction`,
 * or null when there is none: a zoom in never makes a page smaller, also beyond the limits.
 */
export function nextPdfZoom(current: number, direction: 1 | -1): number | null {
  const next =
    direction > 0
      ? PDF_ZOOM_STEPS.find((step) => step > current)
      : PDF_ZOOM_STEPS.filter((step) => step < current).at(-1);
  return next ?? null;
}
