/** The fragment of a passage link: `#highlight=<id>` (ADR 0015). */
const FRAGMENT = /^highlight=(\d{8}T\d{6}Z-[0-9a-f]{6})$/;

/**
 * The id of a passage link fragment, with or without the `#`; null for any other fragment (a
 * heading, a block id), so a heading of a note is never mistaken for a highlight.
 */
export function highlightIdOf(fragment: string | null | undefined): string | null {
  const text = (fragment ?? "").trim().replace(/^#/, "");
  return FRAGMENT.exec(text)?.[1] ?? null;
}
