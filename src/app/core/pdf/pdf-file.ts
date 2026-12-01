import type { Signal } from "@angular/core";
import { signal } from "@angular/core";
import type { PDFDocumentProxy } from "pdfjs-dist/legacy/build/pdf.mjs";

import { basename } from "../markdown/paths";

/** What the viewer of a PDF tab offers while it is shown; later PBIs extend it (zoom, find, …). */
export interface PdfViewerHandle {
  /** The 1-based page at the top of the view. */
  readonly page: Signal<number>;
  /** Scrolls to the 1-based page `page` (clamped to the document). */
  goToPage(page: number): void;
}

/**
 * The PDF a tab shows (`Tab.pdf`): the parsed document and, while the tab is shown, its viewer. The
 * tab owns the document: `TabsService` destroys it when the tab closes or turns into a note tab.
 */
export class PdfFile {
  /** The file name without folders (not the title of the PDF's metadata). */
  readonly title: string;
  /** Set by the PDF component while it shows the document; null while the tab is hidden. */
  readonly viewer = signal<PdfViewerHandle | null>(null);
  /** The page the viewer showed last: a tab shown again opens there. */
  readonly page = signal(1);
  private readonly isDestroyed = signal(false);
  readonly destroyed = this.isDestroyed.asReadonly();

  constructor(
    readonly path: string,
    readonly document: PDFDocumentProxy,
  ) {
    this.title = basename(path);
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
