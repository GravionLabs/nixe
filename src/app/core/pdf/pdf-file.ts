import type { Signal } from "@angular/core";
import { signal } from "@angular/core";
import type { PDFDocumentProxy } from "pdfjs-dist/legacy/build/pdf.mjs";

import type { Highlight } from "../file/backend";
import type { HighlightTarget } from "../highlights/highlights.service";
import { basename } from "../markdown/paths";
import { nextPdfZoom } from "./pdf-zoom";
import type { PdfPosition } from "./pdf-position";

/** What the viewer of a PDF tab offers while it is shown; later PBIs extend it (find, …). */
export interface PdfViewerHandle {
  /** The 1-based page at the top of the view. */
  readonly page: Signal<number>;
  /** Scrolls to the 1-based page `page` (clamped to the document). */
  goToPage(page: number): void;
  /** Opens the find bar (or focuses it when it is open). */
  openFind(): void;
  /** Jumps to a destination of the document (a named or an explicit one) through the link service. */
  goToDestination(dest: string | unknown[]): void;
  /** The highlight commands on the selection of the pages (#829). */
  readonly highlights: HighlightTarget;
  /** Scrolls to the passage of the highlight that `PdfFile.target` holds, and clears it (#829). */
  showTarget(): void;
}

/**
 * The PDF a tab shows (`Tab.pdf`): the parsed document and, while the tab is shown, its viewer. The
 * tab owns the document: `PdfTabsService` destroys it when the tab closes or turns into a note tab.
 */
export class PdfFile {
  /** The file name without folders (not the title of the PDF's metadata). */
  readonly title: string;
  /** Set by the PDF component while it shows the document; null while the tab is hidden. */
  readonly viewer = signal<PdfViewerHandle | null>(null);
  /** The page the viewer showed last: a tab shown again opens there. */
  readonly page = signal(1);
  /** The zoom in percent the user chose, or null for *Fit width*; per tab, not stored. */
  readonly zoom = signal<number | null>(null);
  /** The zoom in percent the viewer shows, also when it fits the width. */
  readonly scale = signal(100);
  /**
   * The position to show when the viewer mounts (#838): `undefined` until the saved one has been
   * read, then the saved one (`null`: the start) and from then on the last one in view, so a tab
   * shown again opens there.
   */
  position: PdfPosition | null | undefined = undefined;
  /**
   * The highlight the viewer shows next, over the reading position (#829): set by a passage link
   * or a search hit, taken by the viewer when it has its pages.
   */
  target: Highlight | null = null;
  private readonly isDestroyed = signal(false);
  readonly destroyed = this.isDestroyed.asReadonly();

  constructor(
    readonly path: string,
    readonly document: PDFDocumentProxy,
  ) {
    this.title = basename(path);
  }

  zoomIn(): void {
    this.stepZoom(1);
  }

  zoomOut(): void {
    this.stepZoom(-1);
  }

  fitWidth(): void {
    this.zoom.set(null);
  }

  private stepZoom(direction: 1 | -1): void {
    const next = nextPdfZoom(this.zoom() ?? this.scale(), direction);
    if (next !== null) this.zoom.set(next);
  }

  /** Destroys the document and its worker task; every later call does nothing. */
  destroy(): void {
    if (this.isDestroyed()) return;
    this.isDestroyed.set(true);
    this.viewer.set(null);
    // The loading task ends the document and its worker; a failure there leaves nothing to clean up.
    this.document.loadingTask.destroy().catch(() => undefined);
  }
}
