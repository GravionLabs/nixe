// The colors of the collections of the Links view (#681): a fixed palette of theme colors.

/** The palette, in the order the colors are handed out. The core holds the same list (`config.rs`). */
export const COLLECTION_COLORS = [
  "red",
  "orange",
  "amber",
  "green",
  "teal",
  "blue",
  "violet",
  "pink",
] as const;

export type CollectionColor = (typeof COLLECTION_COLORS)[number];

/** The color of each collection, by its path below the links folder. */
export type CollectionColors = Readonly<Record<string, string>>;

const isColor = (value: string): value is CollectionColor =>
  (COLLECTION_COLORS as readonly string[]).includes(value);

/** The stored color of a collection; null for none and for an unknown value. */
export function colorOf(colors: CollectionColors, collection: string): CollectionColor | null {
  const value = Object.hasOwn(colors, collection) ? colors[collection]! : "";
  return isColor(value) ? value : null;
}

/** The theme color of a swatch; null leaves it in the neutral default color of its style. */
export function swatch(color: CollectionColor | null): string | null {
  return color === null ? null : `var(--h-${color}-500)`;
}

/** The first color of the palette that no collection uses, else the one used least. */
export function nextColor(colors: CollectionColors): CollectionColor {
  const used = Object.values(colors);
  const count = (color: string): number => used.filter((value) => value === color).length;
  return COLLECTION_COLORS.reduce((best, color) => (count(color) < count(best) ? color : best));
}
