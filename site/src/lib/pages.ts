/** Which Markdown files of `site/` are pages, and at which address each one is. */

/** The pages, relative to `site/`. */
export const PAGE_PATTERN = [
  "index.md",
  "download.md",
  "support.md",
  "privacy.md",
  "guide/**/*.md",
];

/** The id of the page of a file: `guide/editor.md` gives `guide/editor`. */
export function pageId(entry: string): string {
  return entry.replace(/\.md$/, "");
}

/** The path of the page of a file below the base: `/`, `/guide/`, `/guide/editor`. */
export function routeOf(entry: string): string {
  return `/${pageId(entry).replace(/(^|\/)index$/, "$1")}`;
}

/** The title of a page without one in its front matter: its first `# ` heading. */
export function titleOf(markdown: string): string | undefined {
  return /^#\s+(.+?)\s*$/m.exec(markdown)?.[1]?.replaceAll("`", "");
}
