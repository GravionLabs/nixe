import { Injectable, computed, effect, inject, signal } from "@angular/core";

import { DocumentService } from "../file/document.service";
import type { PdfFile } from "../pdf/pdf-file";
import { currentPdfEntry, readPdfOutline } from "../pdf/pdf-outline";
import type { OutlineHeading } from "./outline-core";
import {
  buildOutline,
  collapseToLevel,
  currentHeading,
  markedHeading,
  outlineOf,
} from "./outline-core";

const NONE: ReadonlySet<number> = new Set();

/**
 * The headings of the open note, and where the reader is in it. In a PDF tab the entries are the
 * outline (bookmarks) of the document and the reader is on a page (#840).
 */
@Injectable({ providedIn: "root" })
export class OutlineService {
  private readonly doc = inject(DocumentService);

  /** 1-based first visible line of the viewer or the editor; set by whichever shows the note. */
  readonly topLine = signal<number | null>(null);
  /** The text in the editor while it is open, so the outline follows typing before it is saved. */
  readonly editorText = signal<string | null>(null);

  /** The PDF of the tab this outline belongs to; set when the tab is made, null for a note tab. */
  pdfSource: () => PdfFile | null = () => null;
  /** The PDF the panel shows the outline of, or null for a note. */
  readonly pdf = computed(() => {
    const file = this.pdfSource();
    return file && !file.destroyed() ? file : null;
  });
  private readonly pdfEntries = signal<{
    file: PdfFile | null;
    entries: readonly OutlineHeading[];
  }>({ file: null, entries: [] });

  /** The headings of the note; empty for a PDF tab (see `entries`). */
  readonly headings = computed(() => outlineOf(this.editorText() ?? this.doc.content()));
  /** What the panel lists: the headings of the note or the outline of the PDF. */
  readonly entries = computed<readonly OutlineHeading[]>(() => {
    const file = this.pdf();
    if (!file) return this.headings();
    const loaded = this.pdfEntries();
    return loaded.file === file ? loaded.entries : [];
  });
  readonly tree = computed(() => buildOutline(this.entries()));
  readonly current = computed(() => {
    const file = this.pdf();
    return file
      ? currentPdfEntry(this.entries(), file.page())
      : currentHeading(this.headings(), this.topLine());
  });

  private readonly fold = signal<{ path: string | null; set: ReadonlySet<number> }>({
    path: null,
    set: new Set(),
  });
  /** What a fold belongs to: the note or the PDF it was made in. */
  private foldKey(): string | null {
    return this.pdf()?.path ?? this.doc.path();
  }
  /** Headings that are folded: their children are hidden. A fold belongs to the note it was made in. */
  readonly folded = computed<ReadonlySet<number>>(() =>
    this.fold().path === this.foldKey() ? this.fold().set : NONE,
  );
  /** The heading to mark: the current one, or its outermost folded ancestor while it is hidden. */
  readonly marked = computed(() => markedHeading(this.tree(), this.current(), this.folded()));

  constructor() {
    // The outline of a PDF is read once per document; a tab that shows another one reads again.
    effect((onCleanup) => {
      const file = this.pdf();
      if (!file) return;
      let stale = false;
      onCleanup(() => (stale = true));
      void readPdfOutline(file.document)
        .catch(() => [])
        .then((entries) => {
          if (!stale) this.pdfEntries.set({ file, entries });
        });
    });
  }

  toggle(index: number): void {
    const next = new Set(this.folded());
    if (!next.delete(index)) next.add(index);
    this.fold.set({ path: this.foldKey(), set: next });
  }

  /** Shows the headings down to `level` (1 to 3) only. */
  collapseTo(level: number): void {
    this.fold.set({ path: this.foldKey(), set: collapseToLevel(this.tree(), level) });
  }

  expandAll(): void {
    this.fold.set({ path: this.foldKey(), set: NONE });
  }
}
