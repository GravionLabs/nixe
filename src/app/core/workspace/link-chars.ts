/** The characters a link reads as a heading, a block or its own bracket (#1853). */

/**
 * Throws, naming them, when `to`, a name or a path, has such a character in a part that `from` does
 * not have: only a new name is refused, an entry that has one can still be renamed and moved.
 */
export function refuseLinkChars(from: string, to: string): void {
  const kept = new Set(from.split("/"));
  if (to.split("/").some((part) => !kept.has(part) && /[#^[\]]/u.test(part)))
    throw new Error(
      $localize`:@@workspace.error.linkCharsInName:A name cannot contain #, ^, [ or ], because links to it would break.`,
    );
}
