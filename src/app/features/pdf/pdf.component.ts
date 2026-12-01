import type { OnDestroy } from "@angular/core";
import { HxButton, HxTooltip } from "@gravionlabs/helix-ui";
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

import type { PdfFile, PdfViewerHandle } from "../../core/pdf/pdf-file";
import type { PdfViewerModule } from "../../core/pdf/pdfjs";
import { PDF_SAFETY, PDF_VIEWER_OPTIONS, loadPdfViewer } from "../../core/pdf/pdfjs";
import { nextPdfZoom } from "../../core/pdf/pdf-zoom";
import { CURRENT_TAB } from "../../core/tabs/tabs.service";

type PdfViewer = InstanceType<PdfViewerModule["PDFViewer"]>;
/** `abortSignal` (it ends the observers of the viewer) is an option of PDF.js 6.5 its types lack. */
type PdfViewerOptions = ConstructorParameters<PdfViewerModule["PDFViewer"]>[0] & {
  abortSignal: AbortSignal;
};

/** The viewer that shows a document, and what ends it. */
interface Mounted {
  readonly file: PdfFile;
  readonly viewer: PdfViewer;
  readonly handle: PdfViewerHandle;
  readonly container: HTMLDivElement;
  /** Ends the listeners of the event bus and the observers of the viewer. */
  readonly abort: AbortController;
}

/** The scale that fits a page to the width of the tab; it is set again when the tab is resized. */
const FIT = "page-width";

/** The wheel travel in pixels that is one zoom step: a notch of a mouse wheel, several pinch events. */
const WHEEL_STEP = 40;
/** The pixels of one line, for a wheel that reports lines. */
const WHEEL_LINE = 40;

/**
 * One PDF in the main area (ADR 0013): every page in a continuously scrolled column, fitted to the
 * width or zoomed (`PdfFile.zoom`), with the viewer components of PDF.js (virtualised pages, selectable text). The tab owns the
 * document (`Tab.pdf`); this component owns the viewer while the tab is shown.
 */
@Component({
  selector: "app-pdf",
  imports: [HxButton, HxTooltip],
  templateUrl: "./pdf.component.html",
  styleUrl: "./pdf.component.css",
  host: { "(wheel)": "onWheel($event)" },
})
export class PdfComponent implements OnDestroy {
  private readonly tab = inject(CURRENT_TAB);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);

  protected readonly file = this.tab.pdf;
  protected readonly error = signal<string | null>(null);
  protected readonly canZoomIn = computed(() => this.canZoom(1));
  protected readonly canZoomOut = computed(() => this.canZoom(-1));
  /** The wheel travel since the last zoom step. */
  private wheelTravel = 0;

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
  }

  ngOnDestroy(): void {
    this.unmount();
    this.resizes?.disconnect();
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
    this.error.set(null);

    const abort = new AbortController();
    const { signal: aborted } = abort;
    const eventBus = new pdfjs.EventBus();
    const options: PdfViewerOptions = {
      container,
      viewer: container.querySelector<HTMLDivElement>(".pdfViewer")!,
      eventBus,
      abortSignal: aborted,
      ...PDF_VIEWER_OPTIONS,
      ...PDF_SAFETY.viewer,
    };
    const viewer = new pdfjs.PDFViewer(options);
    eventBus.on(
      "pagesinit",
      () => {
        this.applyZoom();
        // A tab shown again opens with its zoom at the page it showed last.
        if (file.page() > 1) viewer.currentPageNumber = file.page();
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
    const handle: PdfViewerHandle = {
      page: file.page.asReadonly(),
      goToPage: (page) => {
        const last = file.document.numPages;
        viewer.currentPageNumber = Math.min(Math.max(Math.round(page), 1), last);
      },
    };
    this.mounted = { file, viewer, handle, container, abort };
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
    if (mounted.file.viewer() === mounted.handle) mounted.file.viewer.set(null);
    // Stops the rendering and lets go of the pages; the document itself belongs to the tab.
    mounted.viewer.setDocument(null);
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
}
