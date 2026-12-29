import type { Highlight, HighlightKind } from "../file/backend";
import type { RootedPath } from "../workspace/reading-root";

/** The document a passage link opens: its kind and its place; `at` is null outside every root. */
export interface HighlightSource {
  readonly kind: Extract<HighlightKind, "epub" | "pdf">;
  readonly at: RootedPath | null;
}

/** The highlight of the source, or the message that says why there is none. */
export type HighlightMatch =
  | { readonly highlight: Highlight; readonly message: null }
  | { readonly highlight: null; readonly message: string };

/**
 * Whether `found` is a highlight of `source`: the same kind, root and path, with the anchor its
 * reader needs (the CFI of a book, the page of a PDF). `found` is null when no highlight has the id.
 */
export function matchHighlight(found: Highlight | null, source: HighlightSource): HighlightMatch {
  if (!found) {
    return {
      highlight: null,
      message: $localize`:@@tabs.highlight.missing:The highlight no longer exists`,
    };
  }
  const { kind, at } = source;
  const anchor = kind === "epub" ? found.cfi : found.page;
  if (found.kind === kind && anchor && found.root === at?.root && found.path === at.rel) {
    return { highlight: found, message: null };
  }
  return {
    highlight: null,
    message: $localize`:@@tabs.highlight.otherSource:The highlight belongs to another source`,
  };
}
