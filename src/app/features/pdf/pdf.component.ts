import type { OnDestroy } from "@angular/core";
import type { HxMenuItem } from "@gravionlabs/helix-ui";
import { HxButton, HxInput, HxMenu, HxToggleButton, HxTooltip } from "@gravionlabs/helix-ui";
import {
  ChangeDetectorRef,
  Component,
  ElementRef,
  afterRenderEffect,
  computed,
  effect,
  inject,
  Injector,
  signal,
  untracked,
  ViewChild,
} from "@angular/core";
import type { Signal } from "@angular/core";
import { openUrl } from "@tauri-apps/plugin-opener";

import { ShortcutService } from "../../core/commands/shortcut.service";
import type { Highlight } from "../../core/file/backend";
import { HighlightsNoteService } from "../../core/highlights/highlights-note.service";
import type { HighlightTarget } from "../../core/highlights/highlights.service";
import { HighlightsService } from "../../core/highlights/highlights.service";
import type { PagePositions } from "../../core/highlights/highlights-note";
import { findQuote } from "../../core/highlights/text-quote";
import type { TextSpan } from "../../core/highlights/text-quote";
import type { PdfFile, PdfViewerHandle } from "../../core/pdf/pdf-file";
import type { PageText } from "../../core/pdf/pdf-highlights";
import {
  contentText,
  hasText,
  layerText,
  positionOnPage,
  rangeQuote,
  rangeSpan,
  spansOverlap,
} from "../../core/pdf/pdf-highlights";
import { createPdfLinkService } from "../../core/pdf/pdf-links";
import type { PdfPosition } from "../../core/pdf/pdf-position";
import { clampPdfPosition, pdfPosition, samePdfPosition } from "../../core/pdf/pdf-position";
import { PdfService } from "../../core/pdf/pdf.service";
import type { PdfViewerModule } from "../../core/pdf/pdfjs";
import {
  PDF_SAFETY,
  PDF_VIEWER_OPTIONS,
  loadPdfViewer,
  pdfjsImagesUrl,
} from "../../core/pdf/pdfjs";
import { nextPdfZoom } from "../../core/pdf/pdf-zoom";
import { CURRENT_TAB, TabsService } from "../../core/tabs/tabs.service";
import { anchorOf, drawPageHighlights, highlightIdAt } from "./pdf-highlight-layer";
import { commandErrorMessage } from "../../core/i18n/command-error";

type PdfViewer = InstanceType<PdfViewerModule["PDFViewer"]>;
/** `abortSignal` (it ends the observers of the viewer) is an option of PDF.js 6.5 its types lack. */
type PdfViewerOptions = ConstructorParameters<PdfViewerModule["PDFViewer"]>[0] & {
  abortSignal: AbortSignal;
};

/** What the controller of PDF.js reports about a search: the hit in view and all of them. */
interface FindCounts {
  readonly current: number;
  readonly total: number;
}

/** The viewer that shows a document, and what ends it. */
interface Mounted {
  readonly file: PdfFile;
  readonly viewer: PdfViewer;
  readonly handle: PdfViewerHandle;
  readonly container: HTMLDivElement;
  /** Ends the listeners of the event bus and the observers of the viewer. */
  readonly abort: AbortController;
  readonly eventBus: InstanceType<PdfViewerModule["EventBus"]>;
}

/** The messages of the highlight commands in a PDF tab when they write nothing (#829). */
export const PDF_HIGHLIGHT_MESSAGES = {
  noSelection: "Select a passage of the PDF first",
  noText: "This page has no text layer (a scan): it cannot be highlighted",
  acrossPages: "A selection across pages cannot be highlighted: select a passage of one page",
  outsideRoots: "Only a PDF in the vault or a folder of the workspace can be highlighted",
  noHighlight: "The selection is in no highlight",
} as const;

/** The selected passage of one page: the page, its text layer and the range. */
interface PageSelection {
  page: number;
  text: PageText;
  range: Range;
}

/** The scale that fits a page to the width of the tab; it is set again when the tab is resized. */
const FIT = "page-width";

/** The wheel travel in pixels that is one zoom step: a notch of a mouse wheel, several pinch events. */
const WHEEL_STEP = 40;
/** The pixels of one line, for a wheel that reports lines. */
const WHEEL_LINE = 40;

/**
 * The keys that move by a page, as in a document reader. Arrow up and down and Space are left to
 * the scrolled column, which moves by a line and by a screen.
 */
const PAGE_KEYS: Readonly<Record<string, (page: number, count: number) => number>> = {
  PageDown: (page) => page + 1,
  ArrowRight: (page) => page + 1,
  PageUp: (page) => page - 1,
  ArrowLeft: (page) => page - 1,
  Home: () => 1,
  End: (_, count) => count,
};

/**
 * One PDF in the main area (ADR 0013): every page in a continuously scrolled column, fitted to the
 * width or zoomed (`PdfFile.zoom`), with the viewer components of PDF.js (virtualised pages,
 * selectable text, links). The tab owns the document (`Tab.pdf`); this component owns the viewer
 * while the tab is shown.
 */
@Component({
  selector: "app-pdf",
  imports: [HxButton, HxInput, HxMenu, HxToggleButton, HxTooltip],
  templateUrl: "./pdf.component.html",
  styleUrl: "./pdf.component.css",
  host: {
    "(keydown)": "onKey($event)",
    "(wheel)": "onWheel($event)",
    "(contextmenu)": "onContextMenu($event)",
    "(click)": "onClick($event)",
  },
})
export class PdfComponent implements OnDestroy {
  private readonly tab = inject(CURRENT_TAB);
  private readonly tabs = inject(TabsService);
  protected readonly shortcuts = inject(ShortcutService);
  private readonly pdfs = inject(PdfService);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly store = inject(HighlightsService);
  /** Taken when a note is written: it needs the workspace, which a viewer alone does not. */
  private readonly injector = inject(Injector);
  private readonly changes = inject(ChangeDetectorRef);
  /** The popup menu of the highlight entries: opened by a right click, a click and the header. */
  // A decorator: the specs run without the compiler transform of signal queries.
  @ViewChild(HxMenu) private highlightMenu?: HxMenu;
  protected readonly menuItems = signal<HxMenuItem[]>([]);
  /** The stored highlights of the shown PDF (#829); only these are drawn. */
  private highlights: Highlight[] = [];
  /** The highlight a passage link or a search hit goes to, until its page has drawn it. */
  private reveal: Highlight | null = null;
  /** The last selection of the pages (`rememberSelection`). */
  private lastRange: Range | null = null;
  /** True once the highlights of the mounted viewer are loaded. */
  private highlightsLoaded = false;
  /** True while this is the shown tab of the focused pane. */
  private readonly active = computed(() => this.tabs.activeTab() === this.tab);

  protected readonly file = this.tab.pdf;
  protected readonly error = signal<string | null>(null);
  protected readonly canZoomIn = computed(() => this.canZoom(1));
  protected readonly canZoomOut = computed(() => this.canZoom(-1));
  /** The wheel travel since the last zoom step. */
  private wheelTravel = 0;
  /** The 1-based page at the top of the view. */
  protected readonly page = computed(() => this.file()?.page() ?? 1);
  protected readonly pageCount = computed(() => this.file()?.document.numPages ?? 0);

  protected readonly findOpen = signal(false);
  protected readonly findQuery = signal("");
  protected readonly findCase = signal(false);
  private readonly findCounts = signal<FindCounts>({ current: 0, total: 0 });
  /** True while the controller still reads the pages: the total can grow. */
  private readonly findPending = signal(false);
  protected readonly findStatus: Signal<string> = computed(() => {
    if (!this.findQuery()) return "";
    const { current, total } = this.findCounts();
    if (total === 0) return this.findPending() ? "" : "No matches";
    return `${current} / ${total}`;
  });

  private mounted: Mounted | null = null;
  /** Counts the mounts and unmounts: a viewer that loads after either is dropped. */
  private generation = 0;
  /** The pane is resized (the window, the split, a side panel): the pages fit again. */
  private readonly resizes =
    typeof ResizeObserver === "function" ? new ResizeObserver(() => this.resized()) : null;

  constructor() {
    // After the render: the container is part of the template.
    afterRenderEffect(() => {
      const file = this.file();
      const live = file !== null && !file.destroyed();
      const container = this.host.nativeElement.querySelector<HTMLDivElement>(".viewport");
      untracked(() => {
        if (live && container) void this.mount(file, container);
        else this.unmount();
      });
    });
    // The buttons, the commands and the status bar set the zoom on the file.
    effect(() => {
      this.file()?.zoom();
      untracked(() => this.applyZoom());
    });
    // A tab that opens or becomes active takes the keys, unless the focus is inside it already.
    afterRenderEffect(() => {
      if (!this.active()) return;
      untracked(() => {
        if (!this.host.nativeElement.contains(document.activeElement)) this.focusPages();
      });
    });
  }

  ngOnDestroy(): void {
    this.unmount();
    this.resizes?.disconnect();
  }

  /** Scrolls to the 1-based page `page`, clamped to the document. */
  protected goTo(page: number): void {
    this.file()?.viewer()?.goToPage(page);
  }

  /** Opens the find bar (⌘/Ctrl+F), or focuses it when it is open. */
  protected openFind(): void {
    this.findOpen.set(true);
    setTimeout(() => {
      const input = this.host.nativeElement.querySelector<HTMLInputElement>(".find-input");
      input?.focus();
      input?.select();
    });
    this.dispatchFind("");
  }

  protected closeFind(): void {
    if (!this.findOpen()) return;
    this.findOpen.set(false);
    this.findCounts.set({ current: 0, total: 0 });
    this.findPending.set(false);
    this.mounted?.eventBus.dispatch("findbarclose", { source: this });
    this.focusPages();
  }

  protected onFindKeydown(event: KeyboardEvent): void {
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      this.closeFind();
    } else if (event.key === "Enter") {
      event.preventDefault();
      this.findStep(event.shiftKey ? -1 : 1);
    }
  }

  protected setFindQuery(query: string): void {
    this.findQuery.set(query);
    this.dispatchFind("");
  }

  protected toggleFindCase(): void {
    this.findCase.update((v) => !v);
    this.dispatchFind("casesensitivitychange");
  }

  /** The next or previous hit, with wrap-around (the controller wraps at both ends). */
  protected findStep(step: 1 | -1): void {
    this.dispatchFind("again", step === -1);
  }

  /** Hands the search to `PDFFindController`; an empty query clears the highlights. */
  private dispatchFind(type: string, findPrevious = false): void {
    const mounted = this.mounted;
    if (!mounted || !this.findOpen()) return;
    const query = this.findQuery();
    if (!query) {
      this.findCounts.set({ current: 0, total: 0 });
      this.findPending.set(false);
    } else {
      this.findPending.set(true);
    }
    mounted.eventBus.dispatch("find", {
      source: this,
      type,
      query,
      caseSensitive: this.findCase(),
      entireWord: false,
      highlightAll: true,
      findPrevious,
      matchDiacritics: false,
    });
  }

  /** Goes to the page typed into the field; anything else than a page of the document is undone. */
  protected jump(field: HTMLInputElement): void {
    const typed = field.value.trim();
    const page = /^\d+$/.test(typed) ? Number(typed) : NaN;
    const valid = page >= 1 && page <= this.pageCount();
    if (valid) this.goTo(page);
    field.value = String(valid ? page : this.page());
  }

  /** Shows the current page in the field again. */
  protected restore(field: HTMLInputElement): void {
    field.value = String(this.page());
  }

  /** Page up and down, Home, End and the left and right arrows move by a page. */
  protected onKey(event: KeyboardEvent): void {
    if (event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey) return;
    const target = event.target;
    if (target instanceof Element && target.closest("input, textarea, select, [contenteditable]"))
      return;
    const move = Object.hasOwn(PAGE_KEYS, event.key) ? PAGE_KEYS[event.key] : undefined;
    if (!move || !this.file()?.viewer()) return;
    event.preventDefault();
    this.goTo(move(this.page(), this.pageCount()));
  }

  private focusPages(): void {
    this.host.nativeElement.querySelector<HTMLElement>(".viewport")?.focus({ preventScroll: true });
  }

  /** The highlight commands of this tab (#829); the palette reaches them through the viewer handle. */
  private readonly highlightTarget: HighlightTarget = {
    highlightSelection: (withComment) => this.highlightSelection(withComment),
    editHighlightComment: () => this.editHighlightComment(),
    removeHighlight: () => this.removeHighlight(),
    createNoteFromHighlights: () => this.createNoteFromHighlights(),
  };

  /** The stored highlights of the PDF; none outside the roots. They are drawn once loaded. */
  private async loadHighlights(file: PdfFile): Promise<void> {
    const generation = this.generation;
    const at = this.pdfs.locate(file.path);
    const list = at ? await this.store.list(at.root, at.rel) : [];
    // A load that ends after the tab was hidden or given another PDF is dropped.
    if (generation !== this.generation || this.mounted?.file !== file) return;
    // Highlights stored meanwhile (a command while the list loaded) stay.
    const known = new Set(this.highlights.map((h) => h.id));
    this.highlights = [
      ...this.highlights,
      ...list.filter((h) => h.kind === "pdf" && h.page !== null && !known.has(h.id)),
    ];
    this.highlightsLoaded = true;
    this.drawAll();
  }

  /** Draws the highlights of every page whose text PDF.js has drawn. */
  private drawAll(): void {
    const mounted = this.mounted;
    if (!mounted) return;
    for (let page = 1; page <= mounted.viewer.pagesCount; page++) this.drawPage(page);
  }

  /** The div of a page while the viewer has it. */
  private pageDiv(page: number): HTMLElement | null {
    const view = this.mounted?.viewer.getPageView(page - 1) as { div?: HTMLElement } | undefined;
    return view?.div ?? null;
  }

  /** Draws the highlights of one page again; brings a passage that waits for it into view. */
  private drawPage(page: number): void {
    const div = this.pageDiv(page);
    if (!div) return;
    const layer = drawPageHighlights(
      div,
      this.highlights.filter((h) => h.page === page),
    );
    const reveal = this.reveal;
    if (!reveal || reveal.page !== page || !this.highlightsLoaded) return;
    const mark = layer?.querySelector<HTMLElement>(`[data-highlight="${reveal.id}"]`);
    // The text of the page is drawn but the quote is not in it: the page is as far as it goes.
    if (!mark && !div.querySelector(".textLayer")) return;
    this.reveal = null;
    const container = this.mounted?.container;
    if (!mark || !container) return;
    const box = container.getBoundingClientRect();
    container.scrollTop += mark.getBoundingClientRect().top - box.top - box.height / 3;
  }

  /** Goes to the passage that `PdfFile.target` holds and clears it (a passage link, #829). */
  private showTarget(): void {
    const mounted = this.mounted;
    const target = mounted?.file.target;
    if (!mounted || !target || mounted.viewer.pagesCount === 0) return;
    mounted.file.target = null;
    this.reveal = target;
    mounted.handle.goToPage(target.page ?? 1);
    this.drawPage(target.page ?? 1);
  }

  /** The selection of the document when it is in the pages and holds text; else null. */
  private pagesRange(): Range | null {
    const selection = document.getSelection();
    if (!selection || selection.rangeCount === 0 || selection.isCollapsed) return null;
    const range = selection.getRangeAt(0);
    return this.mounted?.container.contains(range.startContainer) ? range : null;
  }

  /**
   * Keeps the last selection of the pages: the selection is one of the document, so the palette,
   * the header button or a menu entry takes it away before the command runs. A click into the
   * pages that selects nothing forgets it.
   */
  private rememberSelection(): void {
    const selection = document.getSelection();
    const container = this.mounted?.container;
    if (!selection || selection.rangeCount === 0 || !container) return;
    const range = selection.getRangeAt(0);
    if (!container.contains(range.startContainer)) return;
    this.lastRange = selection.isCollapsed ? null : range.cloneRange();
  }

  /** The selection of the pages a command acts on: the live one, else the one kept last. */
  private selectedRange(): Range | null {
    const live = this.pagesRange();
    if (live) return live;
    const kept = this.lastRange;
    return kept && kept.startContainer.isConnected && kept.endContainer.isConnected ? kept : null;
  }

  /** Clears the selection of the pages after it was highlighted. */
  private clearSelection(): void {
    this.lastRange = null;
    if (this.pagesRange()) document.getSelection()?.removeAllRanges();
  }

  /** The page of a node inside the pages; null outside them. */
  private pageOf(node: Node | null): number | null {
    const element = node instanceof Element ? node : (node?.parentElement ?? null);
    const div = element?.closest<HTMLElement>(".page[data-page-number]");
    if (!div || !this.mounted?.container.contains(div)) return null;
    const page = Number(div.dataset["pageNumber"]);
    return Number.isInteger(page) && page >= 1 ? page : null;
  }

  /** True when the page has text: read from its text layer, else from the document. */
  private async pageHasText(page: number): Promise<boolean> {
    const layer = this.pageDiv(page)?.querySelector(".textLayer");
    if (layer && hasText(layerText(layer).model)) return true;
    const text = await this.pageText(page);
    return text !== null && hasText(text);
  }

  /** The text of a page from the document, without drawing it; null when it cannot be read. */
  private async pageText(page: number): Promise<ReturnType<typeof contentText> | null> {
    const file = this.mounted?.file;
    if (!file) return null;
    try {
      const content = await (await file.document.getPage(page)).getTextContent();
      return contentText(content.items);
    } catch {
      return null;
    }
  }

  /**
   * The selection of the pages when a command runs: one page and the text it covers. Null after a
   * message that says why nothing is written: no selection, a scanned page, two pages.
   */
  private async selection(): Promise<PageSelection | null> {
    const range = this.selectedRange();
    const page = range ? this.pageOf(range.startContainer) : null;
    if (range && page !== null) {
      if (this.pageOf(range.endContainer) !== page)
        return this.refuse(PDF_HIGHLIGHT_MESSAGES.acrossPages);
      const layer = this.pageDiv(page)?.querySelector(".textLayer");
      const text = layer ? layerText(layer) : null;
      if (text && rangeSpan(text, range)) return { page, text, range };
    }
    // Nothing of a page is selected: a page without text says why.
    const at = page ?? this.mounted?.file.page() ?? 1;
    if (!(await this.pageHasText(at))) return this.refuse(PDF_HIGHLIGHT_MESSAGES.noText);
    return this.refuse(PDF_HIGHLIGHT_MESSAGES.noSelection);
  }

  /** The root and the relative path of the PDF; null after a message outside every root. */
  private source(): { root: string; rel: string } | null {
    const file = this.mounted?.file;
    if (!file) return null;
    return this.pdfs.locate(file.path) ?? this.refuse(PDF_HIGHLIGHT_MESSAGES.outsideRoots);
  }

  private refuse(message: string): null {
    this.store.inform(message);
    return null;
  }

  /** The span of a stored highlight in the text of its page; null when the quote is not there. */
  private spanOf(highlight: Highlight, text: PageText): TextSpan | null {
    return findQuote(text.model.text, anchorOf(highlight));
  }

  /** The stored highlights of the selected page that share text with the selection, oldest first. */
  private covering(selected: PageSelection): Highlight[] {
    const span = rangeSpan(selected.text, selected.range);
    if (!span) return [];
    return this.highlights.filter((h) => {
      if (h.page !== selected.page) return false;
      const at = this.spanOf(h, selected.text);
      return at !== null && spansOverlap(at, span);
    });
  }

  /** The stored highlight that the selection overlaps; null after a message. */
  private async overlapped(): Promise<Highlight | null> {
    if (!this.source()) return null;
    const selected = await this.selection();
    if (!selected) return null;
    return this.covering(selected)[0] ?? this.refuse(PDF_HIGHLIGHT_MESSAGES.noHighlight);
  }

  async highlightSelection(withComment: boolean): Promise<void> {
    const mounted = this.mounted;
    const source = this.source();
    if (!mounted || !source) return;
    const selected = await this.selection();
    if (!selected) return;
    const anchor = rangeQuote(selected.text, selected.range);
    if (!anchor) return void this.refuse(PDF_HIGHLIGHT_MESSAGES.noSelection);
    const run = this.generation;
    let comment = "";
    if (withComment) {
      const answer = await this.store.askComment("Highlight with comment");
      if (answer === null) return;
      comment = answer;
    }
    const added = await this.store.add({
      kind: "pdf",
      root: source.root,
      path: source.rel,
      page: selected.page,
      prefix: anchor.prefix,
      suffix: anchor.suffix,
      quote: anchor.quote,
      comment,
    });
    // A failed write draws nothing; a viewer that went meanwhile has nothing to draw on.
    if (!added || run !== this.generation) return;
    this.highlights = [...this.highlights, added];
    this.clearSelection();
    this.drawPage(selected.page);
  }

  async editHighlightComment(): Promise<void> {
    const highlight = await this.overlapped();
    if (highlight) await this.editComment(highlight);
  }

  private async editComment(highlight: Highlight): Promise<void> {
    const run = this.generation;
    const comment = await this.store.askComment("Edit highlight comment", highlight.comment);
    if (comment === null) return;
    const updated = await this.store.setComment(highlight.id, comment);
    if (!updated || run !== this.generation) return;
    this.highlights = this.highlights.map((h) => (h.id === updated.id ? updated : h));
  }

  async removeHighlight(): Promise<void> {
    const highlight = await this.overlapped();
    if (highlight) await this.removeOne(highlight);
  }

  private async removeOne(highlight: Highlight): Promise<void> {
    const run = this.generation;
    const removed = await this.store.remove(highlight, (back) => {
      if (run !== this.generation) return;
      this.highlights = [...this.highlights, back];
      this.drawPage(back.page ?? 1);
    });
    // Only a highlight whose file is gone is undrawn.
    if (!removed || run !== this.generation) return;
    this.highlights = this.highlights.filter((h) => h.id !== highlight.id);
    this.drawPage(highlight.page ?? 1);
  }

  async createNoteFromHighlights(): Promise<void> {
    const file = this.mounted?.file;
    const source = this.source();
    if (!file || !source) return;
    await this.injector.get(HighlightsNoteService).createNote({
      kind: "pdf",
      root: source.root,
      path: source.rel,
      title: file.title,
      positions: (highlights) => this.positions(highlights),
    });
  }

  /** The place of each highlight in the text of its page, for the order of the note. */
  private async positions(highlights: readonly Highlight[]): Promise<PagePositions> {
    const positions = new Map<string, number>();
    const pages = [...new Set(highlights.map((h) => h.page ?? 0))].filter((p) => p >= 1);
    for (const page of pages) {
      const text = await this.pageText(page);
      if (!text) continue;
      for (const h of highlights) {
        if (h.page !== page) continue;
        const at = positionOnPage(text, anchorOf(h));
        if (at !== null) positions.set(h.id, at);
      }
    }
    return positions;
  }

  /** The entries for a selection and a highlight; the comment of the highlight comes first. */
  private menuFor(selected: boolean, highlight: Highlight | null): HxMenuItem[] {
    const items: HxMenuItem[] = [];
    if (selected) {
      items.push(
        { label: "Highlight", command: () => void this.highlightSelection(false) },
        { label: "Highlight with comment", command: () => void this.highlightSelection(true) },
      );
    }
    if (highlight) {
      if (items.length > 0) items.push({ separator: true });
      items.push(
        { label: highlight.comment.trim().slice(0, 200) || "No comment", disabled: true },
        { label: "Edit comment", command: () => void this.editComment(highlight) },
        { label: "Remove highlight", command: () => void this.removeOne(highlight) },
      );
    }
    return items;
  }

  /** The entries for a pointer event on the pages; null (and the menu of the WebView) for none. */
  private pagesMenu(event: MouseEvent, click: boolean): HxMenuItem[] | null {
    const mounted = this.mounted;
    const target = event.target instanceof Node ? event.target : null;
    if (!mounted || !target || this.pageOf(target) === null) return null;
    if (!this.pdfs.locate(mounted.file.path)) return null;
    // The live selection: a right click keeps it, a click into the pages ends it.
    const range = this.pagesRange();
    const page = range ? this.pageOf(range.startContainer) : null;
    const layer = page !== null ? this.pageDiv(page)?.querySelector(".textLayer") : null;
    const selected =
      range && page !== null && layer && this.pageOf(range.endContainer) === page
        ? { page, text: layerText(layer), range }
        : null;
    const here = selected && rangeSpan(selected.text, selected.range) ? selected : null;
    // A click that ends a selection or follows a link is no click on a highlight.
    if (click && (here || (target instanceof Element && target.closest("a")))) return null;
    const id = highlightIdAt(mounted.container, event.clientX, event.clientY);
    const highlight =
      this.highlights.find((h) => h.id === id) ?? (here ? this.covering(here)[0] : null) ?? null;
    if (!here && !highlight) return null;
    return this.menuFor(here !== null, highlight);
  }

  /** The menu closed: the focus goes back to the viewer, unless a dialog or the user has taken it. */
  protected restoreFocus(): void {
    setTimeout(() => {
      const active = document.activeElement;
      if (active === null || active === document.body)
        this.host.nativeElement.querySelector<HTMLElement>(".viewport")?.focus();
    });
  }

  private showMenuAt(event: MouseEvent, items: HxMenuItem[]): void {
    this.menuItems.set(items);
    // The menu reads its model when it opens.
    this.changes.detectChanges();
    // showAt returns early while the menu is open: close it first, so it moves to the new point.
    this.highlightMenu?.hide(false);
    // The returned-to element is `body`, not `.viewport`: in WebKit the menu is under the pointer when
    // the button comes up, so `auxclick` of that right click targets `body` (the common ancestor of
    // the text and the menu) and HxMenu would take it for a click outside that closes the menu.
    this.highlightMenu?.showAt({ x: event.clientX, y: event.clientY }, document.body);
  }

  /** A right click on a selection or a highlight opens the highlight entries. */
  protected onContextMenu(event: MouseEvent): void {
    const items = this.pagesMenu(event, false);
    if (!items) return;
    event.preventDefault();
    this.showMenuAt(event, items);
  }

  /** A click on a highlight (not one that ends a selection) opens its entries. */
  protected onClick(event: MouseEvent): void {
    if (event.button !== 0 || event.defaultPrevented) return;
    const items = this.pagesMenu(event, true);
    if (items) this.showMenuAt(event, items);
  }

  /** The header button: the entries for the current selection. */
  protected openHighlightMenu(event: Event): void {
    // The commands say why nothing happens without a selection or a highlight.
    this.menuItems.set([
      { label: "Highlight", command: () => void this.highlightSelection(false) },
      { label: "Highlight with comment", command: () => void this.highlightSelection(true) },
      { separator: true },
      { label: "Edit comment", command: () => void this.editHighlightComment() },
      { label: "Remove highlight", command: () => void this.removeHighlight() },
      { separator: true },
      {
        label: "Create note from highlights",
        command: () => void this.createNoteFromHighlights(),
      },
    ]);
    this.changes.detectChanges();
    this.highlightMenu?.toggle(event);
  }

  private async mount(file: PdfFile, container: HTMLDivElement): Promise<void> {
    if (this.mounted?.file === file) return;
    this.unmount();
    const generation = this.generation;
    let pdfjs: PdfViewerModule;
    try {
      pdfjs = await loadPdfViewer();
    } catch (error) {
      if (generation === this.generation)
        this.error.set(`The PDF viewer could not be loaded: ${commandErrorMessage(error)}`);
      return;
    }
    // The tab was closed, hidden or given another document while the viewer loaded.
    if (generation !== this.generation || file.destroyed()) return;
    // The saved position is read once per tab; later mounts show the last position in view.
    if (file.position === undefined) {
      const saved = await this.pdfs.position(file.path);
      if (generation !== this.generation || file.destroyed()) return;
      file.position = saved;
    }
    this.error.set(null);

    const abort = new AbortController();
    const { signal: aborted } = abort;
    const eventBus = new pdfjs.EventBus();
    const linkService = createPdfLinkService(pdfjs, eventBus, (url) => {
      openUrl(url).catch(() => undefined);
    });
    const options: PdfViewerOptions = {
      container,
      viewer: container.querySelector<HTMLDivElement>(".pdfViewer")!,
      eventBus,
      abortSignal: aborted,
      linkService,
      imageResourcesPath: pdfjsImagesUrl(document.baseURI),
      ...PDF_VIEWER_OPTIONS,
      ...PDF_SAFETY.viewer,
    };
    const findController = new pdfjs.PDFFindController({ linkService, eventBus });
    options.findController = findController;
    const viewer = new pdfjs.PDFViewer(options);
    linkService.setViewer(viewer);
    linkService.setDocument(file.document);
    // A link never navigates the WebView, neither by a click with a modifier nor by the middle
    // button: the link service handles every click itself.
    const stay = (event: MouseEvent) => {
      if (event.target instanceof Element && event.target.closest(".annotationLayer a"))
        event.preventDefault();
    };
    container.addEventListener("click", stay, { signal: aborted });
    document.addEventListener("selectionchange", () => this.rememberSelection(), {
      signal: aborted,
    });
    container.addEventListener("auxclick", stay, { signal: aborted });
    /** The position shown last: null until the restore has been applied, so nothing is written before. */
    let shown: PdfPosition | null = null;
    eventBus.on(
      "pagesinit",
      () => {
        this.applyZoom();
        // A passage link wins over the saved position, or the one a tab shown again showed last.
        const target =
          file.target === null && file.position
            ? clampPdfPosition(file.position, viewer.pagesCount)
            : null;
        if (target) this.show(viewer, container, target);
        if (file.target) this.showTarget();
        // What the view shows now, which the restore does not write.
        shown =
          this.positionInView(viewer, container, viewer.currentPageNumber) ??
          target ??
          pdfPosition(1, 0);
      },
      { signal: aborted },
    );
    // A scroll, a jump, a new zoom or width: the position in view is kept and, once it rests, saved.
    eventBus.on(
      "updateviewarea",
      ({ location }: { location?: { pageNumber?: number } }) => {
        if (shown === null || !location?.pageNumber) return;
        const now = this.positionInView(viewer, container, location.pageNumber);
        if (now === null || samePdfPosition(now, shown)) return;
        shown = now;
        file.position = now;
        this.pdfs.savePosition(file.path, now);
      },
      { signal: aborted },
    );
    eventBus.on(
      "pagechanging",
      ({ pageNumber }: { pageNumber: number }) => file.page.set(pageNumber),
      { signal: aborted },
    );
    eventBus.on(
      "scalechanging",
      ({ scale }: { scale: number }) => file.scale.set(Math.round(scale * 100)),
      { signal: aborted },
    );
    // A page whose text PDF.js drew (again: a zoom, a scroll back into view) gets its highlights.
    const drawn = ({ pageNumber }: { pageNumber: number }) => this.drawPage(pageNumber);
    eventBus.on("textlayerrendered", drawn, { signal: aborted });
    eventBus.on("pagerendered", drawn, { signal: aborted });
    const counts = ({ matchesCount }: { matchesCount?: FindCounts }) => {
      if (matchesCount) this.findCounts.set({ ...matchesCount });
    };
    eventBus.on("updatefindmatchescount", counts, { signal: aborted });
    eventBus.on(
      "updatefindcontrolstate",
      (event: { state: number; matchesCount?: FindCounts }) => {
        counts(event);
        // 3 is `FindState.PENDING`; every other state means the search is through.
        this.findPending.set(event.state === 3);
      },
      { signal: aborted },
    );
    const handle: PdfViewerHandle = {
      openFind: () => this.openFind(),
      page: file.page.asReadonly(),
      goToPage: (page) => {
        const last = file.document.numPages;
        viewer.currentPageNumber = Math.min(Math.max(Math.round(page), 1), last);
      },
      goToDestination: (dest) => {
        linkService.goToDestination(dest).catch(() => undefined);
      },
      highlights: this.highlightTarget,
      showTarget: () => this.showTarget(),
    };
    this.mounted = { file, viewer, handle, container, abort, eventBus };
    void this.loadHighlights(file);
    viewer.setDocument(file.document);
    file.viewer.set(handle);
    this.resizes?.observe(container);
  }

  private unmount(): void {
    this.generation++;
    const mounted = this.mounted;
    if (!mounted) return;
    this.mounted = null;
    this.highlights = [];
    this.highlightsLoaded = false;
    this.reveal = null;
    this.lastRange = null;
    this.resizes?.disconnect();
    mounted.abort.abort();
    // The hits go with the viewer; a tab shown again opens with the bar closed.
    this.findOpen.set(false);
    this.findCounts.set({ current: 0, total: 0 });
    this.findPending.set(false);
    // The last position in view is written now, not a second later.
    this.pdfs.flushPosition(mounted.file.path);
    if (mounted.file.viewer() === mounted.handle) mounted.file.viewer.set(null);
    // Stops the rendering and lets go of the pages; the document itself belongs to the tab.
    mounted.viewer.setDocument(null);
    mounted.viewer.linkService.setDocument(null);
  }

  /**
   * Ctrl/Cmd + wheel (also a pinch on a trackpad) zooms the PDF around the pointer, and neither the
   * notes nor the page of the WebView.
   */
  protected onWheel(event: WheelEvent): void {
    if (!(event.ctrlKey || event.metaKey)) return;
    event.preventDefault();
    this.wheelTravel +=
      event.deltaMode === WheelEvent.DOM_DELTA_LINE ? event.deltaY * WHEEL_LINE : event.deltaY;
    if (Math.abs(this.wheelTravel) < WHEEL_STEP) return;
    const direction = this.wheelTravel < 0 ? 1 : -1;
    this.wheelTravel = 0;
    const mounted = this.mounted;
    if (!mounted || mounted.viewer.pagesCount === 0) return;
    const { file, viewer, container } = mounted;
    const next = nextPdfZoom(file.zoom() ?? file.scale(), direction);
    if (next === null) return;
    const box = container.getBoundingClientRect();
    // The origin counts from the offset parent of the container, which the container fills.
    viewer.updateScale({
      scaleFactor: next / 100 / viewer.currentScale,
      origin: [event.clientX - box.left, event.clientY - box.top],
    });
    file.zoom.set(next);
  }

  /** The toggle of *Fit width*: on fits again, off keeps the zoom that the fit shows now. */
  protected setFit(file: PdfFile, fit: boolean): void {
    if (fit) file.fitWidth();
    else file.zoom.set(file.scale());
  }

  private canZoom(direction: 1 | -1): boolean {
    const file = this.file();
    return file !== null && nextPdfZoom(file.zoom() ?? file.scale(), direction) !== null;
  }

  /** Shows the zoom of the file; PDF.js keeps the place at the top of the view. */
  private applyZoom(): void {
    const mounted = this.mounted;
    if (!mounted || mounted.viewer.pagesCount === 0) return;
    const zoom = mounted.file.zoom();
    mounted.viewer.currentScaleValue = zoom === null ? FIT : String(zoom / 100);
  }

  private resized(): void {
    if (this.mounted?.file.zoom() === null) this.applyZoom();
    // A zoom the user chose stays; the pages that came into view are drawn.
    else if (this.mounted && this.mounted.viewer.pagesCount > 0) this.mounted.viewer.update();
  }

  /** Scrolls the share `offset` of the page `page` above the top of the view. */
  private show(viewer: PdfViewer, container: HTMLElement, { page, offset }: PdfPosition): void {
    viewer.currentPageNumber = page;
    const div = (viewer.getPageView(page - 1) as { div?: HTMLElement } | undefined)?.div;
    if (div) container.scrollTop = div.offsetTop + offset * div.offsetHeight;
  }

  /** The page `page` (the first one in view) and the share of it above the top of the view. */
  private positionInView(
    viewer: PdfViewer,
    container: HTMLElement,
    page: number,
  ): PdfPosition | null {
    const div = (viewer.getPageView(page - 1) as { div?: HTMLElement } | undefined)?.div;
    if (!div || div.offsetHeight <= 0) return null;
    return pdfPosition(page, (container.scrollTop - div.offsetTop) / div.offsetHeight);
  }
}
