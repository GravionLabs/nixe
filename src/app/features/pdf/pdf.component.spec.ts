// @vitest-environment jsdom
import "@angular/compiler";
import { signal } from "@angular/core";
import type { ComponentFixture } from "@angular/core/testing";
import { TestBed } from "@angular/core/testing";
import { BrowserTestingModule, platformBrowserTesting } from "@angular/platform-browser/testing";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

type Listener = (event: Record<string, unknown>) => void;

/** The viewer components of PDF.js as the component uses them; the real ones run in `e2e/pdf.e2e.ts`. */
const pdfjs = vi.hoisted(() => {
  class EventBus {
    readonly listeners = new Map<string, Listener[]>();
    on(name: string, listener: Listener, options?: { signal?: AbortSignal }): void {
      this.listeners.set(name, [...(this.listeners.get(name) ?? []), listener]);
      options?.signal?.addEventListener("abort", () =>
        this.listeners.set(
          name,
          (this.listeners.get(name) ?? []).filter((l) => l !== listener),
        ),
      );
    }
    dispatch(name: string, event: Record<string, unknown> = {}): void {
      for (const listener of this.listeners.get(name) ?? []) listener(event);
    }
  }
  class PDFViewer {
    static last: PDFViewer | null = null;
    readonly documents: unknown[] = [];
    currentScaleValue = "auto";
    currentPageNumber = 1;
    pagesCount = 0;
    currentScale = 1;
    readonly updateScale = vi.fn();
    readonly update = vi.fn();
    constructor(readonly options: Record<string, unknown> & { eventBus: EventBus }) {
      PDFViewer.last = this;
    }
    setDocument(document: unknown): void {
      this.documents.push(document);
    }
  }
  return { EventBus, PDFViewer, load: vi.fn() };
});

vi.mock("../../core/pdf/pdfjs", async (actual) => ({
  ...(await actual<typeof PdfjsModule>()),
  loadPdfViewer: pdfjs.load,
}));

import { PdfFile } from "../../core/pdf/pdf-file";
import type * as PdfjsModule from "../../core/pdf/pdfjs";
import { CURRENT_TAB } from "../../core/tabs/tabs.service";
import type { Tab } from "../../core/tabs/tabs.service";
import { PdfComponent } from "./pdf.component";

const viewer = () => pdfjs.PDFViewer.last!;

function pdfFile(path = "/v/Papers/doc.pdf"): PdfFile {
  const destroy = vi.fn(async () => undefined);
  return new PdfFile(path, { numPages: 4, loadingTask: { destroy } } as never);
}

async function settle(fixture: ComponentFixture<PdfComponent>): Promise<void> {
  for (let i = 0; i < 4; i++) {
    fixture.detectChanges();
    await fixture.whenStable();
    await new Promise((resolve) => setTimeout(resolve));
  }
}

describe("PdfComponent", () => {
  /** Reports a new size of the pane, as the `ResizeObserver` of the component gets it. */
  let resized: () => void = () => undefined;
  const observed = vi.fn();
  const disconnected = vi.fn();

  beforeAll(() => {
    TestBed.initTestEnvironment(BrowserTestingModule, platformBrowserTesting());
  });

  beforeEach(() => {
    pdfjs.PDFViewer.last = null;
    pdfjs.load.mockReset().mockResolvedValue(pdfjs);
    observed.mockClear();
    disconnected.mockClear();
    vi.stubGlobal(
      "ResizeObserver",
      class {
        constructor(callback: () => void) {
          resized = callback;
        }
        observe = observed;
        disconnect = disconnected;
      },
    );
  });

  afterEach(() => vi.unstubAllGlobals());

  async function render(file: PdfFile | null) {
    const tab = { id: 7, pdf: signal(file) } as unknown as Tab;
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({ providers: [{ provide: CURRENT_TAB, useValue: tab }] });
    // Specs load no style files (`vitest.config.mts`).
    TestBed.overrideComponent(PdfComponent, { set: { styleUrl: undefined, styles: [] } });
    const fixture = TestBed.createComponent(PdfComponent);
    await settle(fixture);
    return { fixture, tab, el: fixture.nativeElement as HTMLElement };
  }

  it("shows the file name in the header", async () => {
    const { el } = await render(pdfFile());

    expect(el.querySelector("h1")?.textContent?.trim()).toBe("doc.pdf");
  });

  it("renders the document with PDFViewer: text layer on, annotations and scripting off", async () => {
    const file = pdfFile();
    const { el } = await render(file);

    const options = viewer().options;
    expect(options["container"]).toBe(el.querySelector(".viewport"));
    expect(options["viewer"]).toBe(el.querySelector(".viewport > .pdfViewer"));
    expect(options).toMatchObject({
      textLayerMode: 1,
      annotationMode: 0,
      annotationEditorMode: -1,
      enableScripting: false,
    });
    expect(options["linkService"]).toBeUndefined();
    expect(options["scriptingManager"]).toBeUndefined();
    expect(options["downloadManager"]).toBeUndefined();
    expect(viewer().documents).toEqual([file.document]);
  });

  it("fits the pages to the width, also after the pane is resized", async () => {
    await render(pdfFile());
    const v = viewer();

    v.pagesCount = 4;
    v.options.eventBus.dispatch("pagesinit");
    expect(v.currentScaleValue).toBe("page-width");

    v.currentScaleValue = "1.2";
    resized();
    expect(v.currentScaleValue).toBe("page-width");
  });

  async function zoomable(file = pdfFile()) {
    const rendered = await render(file);
    const v = viewer();
    v.pagesCount = 4;
    v.options.eventBus.dispatch("pagesinit");
    const button = (name: string) =>
      rendered.el.querySelector<HTMLButtonElement>(`button[aria-label="${name}"]`)!;
    /** What PDF.js reports after it set a scale. */
    const scaled = async (scale: number) => {
      v.options.eventBus.dispatch("scalechanging", { scale });
      await settle(rendered.fixture);
    };
    return { ...rendered, file, v, button, scaled };
  }

  it("shows icon buttons for the zoom with an accessible name, and the percentage", async () => {
    const { el, scaled } = await zoomable();
    await scaled(1.3749);

    const buttons = Array.from(el.querySelectorAll(".head .zoom button"));
    expect(buttons.map((b) => b.getAttribute("aria-label"))).toEqual([
      "Zoom out",
      "Zoom in",
      "Fit width",
    ]);
    expect(buttons.every((b) => b.querySelector("svg") && b.textContent?.trim() === "")).toBe(true);
    expect(el.querySelector(".head .level")?.textContent?.trim()).toBe("137%");
  });

  it("steps the zoom with the buttons; Fit width is the default and shown as pressed", async () => {
    const { fixture, file, v, button, scaled } = await zoomable();
    await scaled(1.37);
    expect(button("Fit width").getAttribute("aria-pressed")).toBe("true");

    button("Zoom in").click();
    await settle(fixture);
    expect(file.zoom()).toBe(150);
    expect(v.currentScaleValue).toBe("1.5");
    expect(button("Fit width").getAttribute("aria-pressed")).toBe("false");

    button("Zoom out").click();
    await settle(fixture);
    expect(v.currentScaleValue).toBe("1.25");

    button("Fit width").click();
    await settle(fixture);
    expect(file.zoom()).toBeNull();
    expect(v.currentScaleValue).toBe("page-width");
    expect(button("Fit width").getAttribute("aria-pressed")).toBe("true");
  });

  it("disables the zoom buttons at the limits", async () => {
    const { fixture, file, button } = await zoomable();

    file.zoom.set(500);
    await settle(fixture);
    expect(button("Zoom in").disabled).toBe(true);
    expect(button("Zoom out").disabled).toBe(false);

    file.zoom.set(25);
    await settle(fixture);
    expect(button("Zoom in").disabled).toBe(false);
    expect(button("Zoom out").disabled).toBe(true);
  });

  it("keeps a chosen zoom when the pane is resized", async () => {
    const { fixture, file, v } = await zoomable();
    file.zoom.set(150);
    await settle(fixture);

    resized();

    expect(v.currentScaleValue).toBe("1.5");
    expect(v.update).toHaveBeenCalled();
  });

  it("opens a tab shown again with its zoom", async () => {
    const file = pdfFile();
    file.zoom.set(200);

    const { v } = await zoomable(file);

    expect(v.currentScaleValue).toBe("2");
  });

  function wheel(el: HTMLElement, init: WheelEventInit): WheelEvent {
    const event = new WheelEvent("wheel", { bubbles: true, cancelable: true, ...init });
    el.querySelector(".viewport")!.dispatchEvent(event);
    return event;
  }

  it.each([{ ctrlKey: true }, { metaKey: true }])(
    "zooms around the pointer with the wheel and %o",
    async (modifier) => {
      const { el, file, v } = await zoomable();

      const event = wheel(el, { ...modifier, deltaY: -100, clientX: 40, clientY: 60 });

      expect(event.defaultPrevented).toBe(true);
      expect(file.zoom()).toBe(110);
      expect(v.updateScale).toHaveBeenCalledWith({ scaleFactor: 1.1, origin: [40, 60] });

      wheel(el, { ...modifier, deltaY: 100 });
      expect(file.zoom()).toBe(100);
    },
  );

  it("adds up the small deltas of a pinch to one step", async () => {
    const { el, file } = await zoomable();

    for (let i = 0; i < 3; i++) wheel(el, { ctrlKey: true, deltaY: -10 });
    expect(file.zoom()).toBeNull();
    wheel(el, { ctrlKey: true, deltaY: -10 });

    expect(file.zoom()).toBe(110);
  });

  it("leaves a plain wheel to the scrolling", async () => {
    const { el, file } = await zoomable();

    const event = wheel(el, { deltaY: -100 });

    expect(event.defaultPrevented).toBe(false);
    expect(file.zoom()).toBeNull();
  });

  it("exposes the current page and goToPage on the tab", async () => {
    const file = pdfFile();
    await render(file);
    const v = viewer();
    const handle = file.viewer()!;

    v.options.eventBus.dispatch("pagechanging", { pageNumber: 3 });
    expect(handle.page()).toBe(3);

    handle.goToPage(2);
    expect(v.currentPageNumber).toBe(2);
    handle.goToPage(99);
    expect(v.currentPageNumber).toBe(4);
    handle.goToPage(0);
    expect(v.currentPageNumber).toBe(1);
  });

  it("opens a tab shown again at the page it showed last", async () => {
    const file = pdfFile();
    file.page.set(3);
    await render(file);

    viewer().options.eventBus.dispatch("pagesinit");

    expect(viewer().currentPageNumber).toBe(3);
  });

  it("lets go of the viewer when the tab is hidden; the document stays with the tab", async () => {
    const file = pdfFile();
    const { fixture } = await render(file);
    const v = viewer();

    fixture.destroy();

    expect(file.viewer()).toBeNull();
    expect(v.documents).toEqual([file.document, null]);
    expect(disconnected).toHaveBeenCalled();
    expect(file.destroyed()).toBe(false);
    // The listeners of the event bus are gone with the viewer.
    v.options.eventBus.dispatch("pagechanging", { pageNumber: 4 });
    expect(file.page()).toBe(1);
  });

  it("lets go of the viewer when the tab destroys its document", async () => {
    const file = pdfFile();
    const { fixture } = await render(file);
    const v = viewer();

    file.destroy();
    await settle(fixture);

    expect(v.documents).toEqual([file.document, null]);
    expect(file.viewer()).toBeNull();
  });

  it("builds no viewer when the tab closes while the viewer loads", async () => {
    let loaded!: (module: typeof pdfjs) => void;
    pdfjs.load.mockReturnValue(new Promise((resolve) => (loaded = resolve)));
    const file = pdfFile();
    const { fixture } = await render(file);

    fixture.destroy();
    file.destroy();
    loaded(pdfjs);
    await new Promise((resolve) => setTimeout(resolve));

    expect(pdfjs.PDFViewer.last).toBeNull();
    expect(file.viewer()).toBeNull();
  });

  it("shows an error when the viewer cannot be loaded", async () => {
    pdfjs.load.mockRejectedValue(new Error("chunk failed"));
    const { el } = await render(pdfFile());

    expect(el.querySelector('[role="alert"]')?.textContent).toContain("chunk failed");
  });
});

describe("PdfFile", () => {
  it("destroys its document once", () => {
    const file = pdfFile();
    const task = (
      file.document as unknown as { loadingTask: { destroy: ReturnType<typeof vi.fn> } }
    ).loadingTask;

    file.destroy();
    file.destroy();

    expect(task.destroy).toHaveBeenCalledTimes(1);
    expect(file.destroyed()).toBe(true);
  });

  it("is titled with the file name without folders", () => {
    expect(pdfFile("C:\\v\\Papers\\Big Report.pdf").title).toBe("Big Report.pdf");
  });
});
