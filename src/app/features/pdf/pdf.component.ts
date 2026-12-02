import type { OnDestroy } from "@angular/core";
import { HxButton, HxInput, HxToggleButton, HxTooltip } from "@gravionlabs/helix-ui";
import {
  Component,
  ElementRef,
  afterRenderEffect,
  computed,
  effect,
  inject,
  signal,
  untracked,
} from "@angular/core";
import type { Signal } from "@angular/core";
import { openUrl } from "@tauri-apps/plugin-opener";

import { ShortcutService } from "../../core/commands/shortcut.service";
import type { PdfFile, PdfViewerHandle } from "../../core/pdf/pdf-file";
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
  imports: [HxButton, HxInput, HxToggleButton, HxTooltip],
  templateUrl: "./pdf.component.html",
  styleUrl: "./pdf.component.css",
  host: { "(keydown)": "onKey($event)", "(wheel)": "onWheel($event)" },
})
export class PdfComponent implements OnDestroy {
  private readonly tab = inject(CURRENT_TAB);
  private readonly tabs = inject(TabsService);
  protected readonly shortcuts = inject(ShortcutService);
  private readonly pdfs = inject(PdfService);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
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

  private async mount(file: PdfFile, container: HTMLDivElement): Promise<void> {
    if (this.mounted?.file === file) return;
    this.unmount();
    const generation = this.generation;
    let pdfjs: PdfViewerModule;
    try {
      pdfjs = await loadPdfViewer();
    } catch (error) {
      if (generation === this.generation)
        this.error.set(`The PDF viewer could not be loaded: ${String(error)}`);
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
    container.addEventListener("auxclick", stay, { signal: aborted });
    /** The position shown last: null until the restore has been applied, so nothing is written before. */
    let shown: PdfPosition | null = null;
    eventBus.on(
      "pagesinit",
      () => {
        this.applyZoom();
        // The saved position, or the one a tab shown again showed last.
        const target = file.position ? clampPdfPosition(file.position, viewer.pagesCount) : null;
        if (target) this.show(viewer, container, target);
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
    };
    this.mounted = { file, viewer, handle, container, abort, eventBus };
    viewer.setDocument(file.document);
    file.viewer.set(handle);
    this.resizes?.observe(container);
  }

  private unmount(): void {
    this.generation++;
    const mounted = this.mounted;
    if (!mounted) return;
    this.mounted = null;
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
