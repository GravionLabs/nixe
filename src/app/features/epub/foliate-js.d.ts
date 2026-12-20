/**
 * The part of foliate-js (plain ES modules without types) that Nixe uses. See ADR 0009.
 */
declare module "foliate-js/view.js" {
  export interface FoliateTocItem {
    label: string;
    href: string;
    subitems?: FoliateTocItem[];
  }

  export interface FoliateSection {
    id: string;
    linear?: string;
  }

  export interface FoliateBook {
    metadata: {
      title?: string | Record<string, string>;
      author?: unknown;
      language?: string | string[];
      identifier?: string;
    };
    toc?: FoliateTocItem[];
    sections: FoliateSection[];
    /** Fires `data` for every resource of the book before it is shown; a renderer rewrites CSS. */
    transformTarget?: EventTarget;
  }

  /** The `<foliate-paginator>` inside a view; `flow` is `paginated` or `scrolled`. */
  export interface FoliateRenderer extends HTMLElement {
    next(): Promise<void>;
    prev(): Promise<void>;
    /** Replaces the CSS that is injected into the frames of the book. */
    setStyles?(css: string): void;
    /** The sections on screen with their documents (#823); a section without an overlay has none. */
    getContents?(): { index: number; doc?: Document; overlayer?: unknown }[];
  }

  /** An annotation of the view; `value` is its CFI. */
  export interface FoliateAnnotation {
    value: string;
  }

  /** The detail of the event `create-overlay`: a section got its overlay, its annotations are added. */
  export interface FoliateCreateOverlay {
    index: number;
  }

  /** The detail of the event `draw-annotation`: `draw` paints the annotation with a function of `Overlayer`. */
  export interface FoliateDrawAnnotation {
    draw<O>(func: (rects: DOMRectList, options: O) => SVGElement, options: O): void;
    annotation: FoliateAnnotation;
  }

  export interface FoliateRelocate {
    /** The table of contents entry that holds the position. */
    tocItem?: { href: string; label: string };
    /** The EPUB CFI of the start of the visible text. */
    cfi?: string;
    /** The share of the book up to the end of the visible page, 0 to 1, by the chapter sizes. */
    fraction?: number;
  }

  /** The `<foliate-view>` element; `view.js` registers it. */
  export interface FoliateView extends HTMLElement {
    renderer: FoliateRenderer;
    open(book: FoliateBook): Promise<void>;
    init(options: { lastLocation?: string | null; showTextStart?: boolean }): Promise<void>;
    goTo(target: string | number): Promise<unknown>;
    /** True for a fixed-layout book (`rendition:layout` `pre-paginated`); set by `open`. */
    isFixedLayout: boolean;
    /** The EPUB CFI of `range` in section `index`. */
    getCFI(index: number, range?: Range): string;
    /** The section of a CFI and a function that finds its range in the document of that section. */
    resolveCFI(cfi: string): { index: number; anchor: (doc: Document) => Range };
    /** Draws an annotation in the overlay of its section, when that section is on screen. */
    addAnnotation(annotation: FoliateAnnotation): Promise<unknown>;
    deleteAnnotation(annotation: FoliateAnnotation): Promise<unknown>;
    next(): Promise<void>;
    prev(): Promise<void>;
    close(): void;
  }

  export function makeBook(file: File): Promise<FoliateBook>;
}

declare module "foliate-js/paginator.js" {
  import type { FoliateBook } from "foliate-js/view.js";

  /** The `<foliate-paginator>` element; the module registers it. */
  export class Paginator extends HTMLElement {
    open(book: FoliateBook): void;
  }
}

declare module "foliate-js/overlayer.js" {
  /** The SVG layer over a section; its static functions draw an annotation. */
  export class Overlayer {
    static highlight: (
      rects: DOMRectList,
      options?: { color?: string; padding?: number },
    ) => SVGElement;
  }
}

declare module "foliate-js/epubcfi.js" {
  /** Negative when the CFI `a` comes before `b` in the book, positive after it, 0 for the same place. */
  export function compare(a: string, b: string): number;
}
