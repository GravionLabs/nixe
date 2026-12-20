import type { FoliateBook, FoliateTocItem } from "foliate-js/view.js";

/** A book that is read and parsed; the reader tab shows it (#487). */
export interface EpubBook {
  /** The file the book was read from. */
  path: string;
  /** The title of the book, or the file name without `.epub` when the book has none. */
  title: string;
  book: FoliateBook;
}

export type EpubFlow = "paginated" | "scrolled";

/** What the commands of the highlights ask of the reader of a book tab (#823). */
export interface EpubReaderHandle {
  /** Highlights the selected passage; with `withComment` the comment dialog opens first. */
  highlightSelection(withComment: boolean): Promise<void>;
  /** Edits the comment of the highlight that the selection overlaps. */
  editHighlightComment(): Promise<void>;
  /** Removes the highlight that the selection overlaps. */
  removeHighlight(): Promise<void>;
  /** Writes or updates the note with the highlights of the book and opens it (#826). */
  createNoteFromHighlights(): Promise<void>;
  /** Jumps to the passage that `Tab.epubTarget` holds, when the book is open; it clears it. */
  showTarget(): Promise<void>;
}

/** The widest a column of the book gets, in px: the line width. */
const LINE_WIDTH = 720;
/** The largest share of the stage that foliate-js may get as its gap, in percent. */
const MAX_GAP = 20;

/** The computed values of the padding tokens of a note. */
export interface BookPadding {
  /** `--nixe-content-padding-x` */
  x: string;
  /** `--nixe-content-padding-top` */
  top: string;
}

/** A length of a theme token in px; px and rem are read, anything else takes the fallback. */
function pixels(value: string, fallback: number, rem: number): number {
  const match = /^(\d*\.?\d+)(px|rem)?$/.exec(value.trim());
  if (!match) return fallback;
  return Number(match[1]) * (match[2] === "rem" ? rem : 1);
}

/**
 * The layout attributes of the foliate-js renderer for a stage of `width` px (#622): columns of at
 * most the line width, two of them in paged mode where the stage has room, and the padding of a note
 * as the space around the text. foliate-js takes `gap` as a share of the stage, so it follows the
 * width: paged, the space beside and between the columns is `gap * width`; scrolled, the space beside
 * the text is `gap / (1 - gap) * width`. A stage without a width (not shown) gets no `gap`. `flow`
 * comes last, so the others are there when it lays the book out.
 */
export function bookLayout(
  flow: EpubFlow,
  width: number,
  padding: BookPadding,
  rem = 16,
): Record<string, string> {
  const x = pixels(padding.x, 40, rem);
  const share = (x / (flow === "scrolled" ? width + x : width)) * 100;
  return {
    "max-inline-size": `${LINE_WIDTH}px`,
    "max-column-count": flow === "scrolled" ? "1" : "2",
    margin: `${pixels(padding.top, 32, rem)}px`,
    ...(width > 0 ? { gap: `${Math.min(share, MAX_GAP).toFixed(3)}%` } : {}),
    flow,
  };
}

/** An entry of the table of contents with the entries below it. */
export interface TocNode {
  /** The number of the entry in reading order; unique in its book. */
  id: number;
  label: string;
  href: string;
  /** 0 for a top entry. */
  depth: number;
  /** The entry of the book, as foliate-js reports it for a position. */
  item: FoliateTocItem;
  children: TocNode[];
}

/** The title of a book; the metadata holds a text or a text per language. */
export function bookTitle(book: FoliateBook, fallback: string): string {
  const raw = book.metadata.title;
  const title =
    typeof raw === "string" ? raw : (Object.values(raw ?? {}).find((t) => t.trim() !== "") ?? "");
  return title.trim() === "" ? fallback : title.trim();
}

/** The table of contents as a tree. */
export function tocTree(items: readonly FoliateTocItem[] | undefined): TocNode[] {
  let id = 0;
  const build = (list: readonly FoliateTocItem[], depth: number): TocNode[] =>
    list.map((item) => ({
      id: id++,
      label: item.label.trim() || item.href,
      href: item.href,
      depth,
      item,
      children: build(item.subitems ?? [], depth + 1),
    }));
  return build(items ?? [], 0);
}

/** The entries that show, in reading order: the children of a folded entry are left out. */
export function visibleToc(tree: readonly TocNode[], folded: ReadonlySet<number>): TocNode[] {
  return tree.flatMap((node) => [
    node,
    ...(folded.has(node.id) ? [] : visibleToc(node.children, folded)),
  ]);
}

/**
 * The ids from the top entry down to the entry of a position; empty when none holds it. The entry
 * of the book itself wins over another one with the same href (a part and its first chapter).
 */
export function tocPath(
  tree: readonly TocNode[],
  target: { href: string } | null | undefined,
): number[] {
  if (!target) return [];
  const find = (nodes: readonly TocNode[], matches: (node: TocNode) => boolean): number[] => {
    for (const node of nodes) {
      if (matches(node)) return [node.id];
      const below = find(node.children, matches);
      if (below.length > 0) return [node.id, ...below];
    }
    return [];
  };
  const same = find(tree, (node) => node.item === target);
  return same.length > 0 ? same : find(tree, (node) => node.href === target.href);
}

/** The saved reading position of a book: a CFI, with the book it belongs to (#489). */
export interface EpubPosition {
  root: string;
  path: string;
  cfi: string;
}

/** The name of a book for the store: the root name and the path relative to that root. */
export { positionKey } from "../workspace/reading-root";

/** The CFI of a stored position; a damaged text, another shape or another book gives `null`. */
export function parsePosition(text: string | null, root: string, relPath: string): string | null {
  if (text === null) return null;
  try {
    const value: unknown = JSON.parse(text);
    if (typeof value !== "object" || value === null) return null;
    const { cfi, root: r, path: p } = value as Partial<EpubPosition>;
    if (typeof cfi !== "string" || cfi === "" || r !== root || p !== relPath) return null;
    return cfi;
  } catch {
    return null;
  }
}

/** The colors of the book: the computed values of the theme tokens of the app (#620). */
export interface BookColors {
  /** `--h-content-background`, the background of a note. */
  background: string;
  /** `--h-text-color` */
  text: string;
  /** `--nixe-link-color` */
  link: string;
  /** `--nixe-selection-background` */
  selection: string;
}

/** The colors for a token that has no value. */
const BOOK_COLORS: Record<"light" | "dark", BookColors> = {
  light: {
    background: "#ffffff",
    text: "#1f2328",
    link: "#0b57d0",
    selection: "rgb(11 87 208 / 30%)",
  },
  dark: {
    background: "#1e1f22",
    text: "#dfe1e5",
    link: "#8ab4f8",
    selection: "rgb(138 180 248 / 30%)",
  },
};

/** Marks an element of the book that has a background image: `bookCss` leaves its colors alone. */
const KEEP_COLORS = "data-nixe-keep-colors";

/** The books whose transform target is guarded by `singleTransformListener`. */
const guardedBooks = new WeakSet<FoliateBook>();

/**
 * Lets `book` take one `data` listener on its transform target and returns it. Every paginator of
 * foliate-js adds one when it opens the book and removes none, and the book outlives its views.
 */
export function singleTransformListener(book: FoliateBook): FoliateBook {
  const target = book.transformTarget;
  if (!target || guardedBooks.has(book)) return book;
  guardedBooks.add(book);
  const add = target.addEventListener.bind(target);
  let listening = false;
  target.addEventListener = (type: string, ...rest: [EventListenerOrEventListenerObject]) => {
    if (type === "data" && listening) return;
    listening ||= type === "data";
    add(type, ...rest);
  };
  return book;
}

/**
 * Marks the elements of a chapter that have a background image, from an inline style or a `<style>`
 * of the chapter: CSS cannot select them, so the reader calls this for every chapter that loads.
 */
export function keepBackgroundImages(doc: Document): void {
  const view = doc.defaultView;
  if (!view) return;
  for (const element of doc.body?.querySelectorAll("*") ?? []) {
    const image = view.getComputedStyle(element).backgroundImage;
    if (image && image !== "none") element.setAttribute(KEEP_COLORS, "");
  }
}

/**
 * The CSS that the reader injects into every frame of the book (foliate-js `setStyles`): the colors
 * of the app theme and the app zoom as the size of the text (100 = the size of the book). A frame
 * cannot read the variables of the app, so the caller passes their values; an empty one takes the
 * fallback of the light or dark scheme. The text colors of the book are overridden (#621): its text
 * takes the color of the theme and loses its background color; images, SVG, the backgrounds of
 * tables and elements marked by `keepBackgroundImages` keep theirs. `:not(#_)` gives the rules the
 * weight of an id, above an `!important` class rule of the book. `--theme-bg-color` is for foliate-js: it paints the pages
 * of a paginated book with it instead of the background the chapter had when it loaded.
 * Inline style in a frame of a `blob:` URL falls under `style-src 'unsafe-inline'` of the app.
 */
export function bookCss(colors: BookColors, dark: boolean, zoom: number): string {
  const fallback = BOOK_COLORS[dark ? "dark" : "light"];
  const color = (name: keyof BookColors): string => colors[name].trim() || fallback[name];
  const background = color("background");
  const text = color("text");
  const link = color("link");
  const size = Math.round(zoom);
  // SVG is a picture with its own colors.
  const kept = `svg, svg *, img, [${KEEP_COLORS}]`;
  const tables = "table, caption, colgroup, col, thead, tbody, tfoot, tr, th, td";
  return `
    html { color-scheme: ${dark ? "dark" : "light"}; background: ${background}; color: ${text} !important; --theme-bg-color: ${background}; }
    body { background: ${background}; color: ${text} !important; }
    body *:not(#_, a:any-link, ${kept}) { color: inherit !important; }
    body *:not(#_, ${tables}, ${kept}) { background-color: transparent !important; }
    body :not(#_, ${kept})::before, body :not(#_, ${kept})::after, body :not(#_, ${kept})::first-letter, body li:not(#_)::marker { color: inherit !important; }
    a:any-link:not(#_, svg *) { color: ${link} !important; }
    ::selection { background: ${color("selection")}; }
    html { font-size: ${size}% !important; }
    body, p, li, dd, dt, td, th, blockquote { font-size: inherit; }
  `;
}

/** True when two ranges of one document share text; ranges that only touch do not (#823). */
export function rangesOverlap(a: Range, b: Range): boolean {
  // START_TO_END compares the end of `a` with the start of `b`, END_TO_START the start of `a` with
  // the end of `b`.
  return (
    a.compareBoundaryPoints(Range.START_TO_END, b) > 0 &&
    a.compareBoundaryPoints(Range.END_TO_START, b) < 0
  );
}

/**
 * The range with both ends in its first and last text node (#823). A selection that starts or ends
 * at an element (Select all, a triple click) gets a CFI without character offsets from foliate-js,
 * which resolves to an empty range; text ends keep the passage. A range without text stays as it is.
 */
export function textBounds(range: Range): Range {
  const root = range.commonAncestorContainer;
  const doc = root.ownerDocument ?? (root as Document);
  const walker = doc.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const texts: Text[] = [];
  // The walker starts at the root, which is the text node itself when the range lies in one.
  for (let node: Node | null = walker.currentNode; node; node = walker.nextNode()) {
    if (node.nodeType === Node.TEXT_NODE && range.intersectsNode(node)) texts.push(node as Text);
  }
  // A text node that the range only touches at its edge is no part of it.
  const first = texts.find((t) => t !== range.startContainer || range.startOffset < t.length);
  const last = [...texts].reverse().find((t) => t !== range.endContainer || range.endOffset > 0);
  if (!first || !last) return range;
  const result = doc.createRange();
  result.setStart(first, first === range.startContainer ? range.startOffset : 0);
  result.setEnd(last, last === range.endContainer ? range.endOffset : last.length);
  return result;
}
