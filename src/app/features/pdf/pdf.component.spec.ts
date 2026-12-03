// @vitest-environment jsdom
import "@angular/compiler";
import { signal } from "@angular/core";
import type { ComponentFixture } from "@angular/core/testing";
import { TestBed } from "@angular/core/testing";
import { BrowserTestingModule, platformBrowserTesting } from "@angular/platform-browser/testing";
import type { HxMenuItem } from "@gravionlabs/helix-ui";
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
  class PDFLinkService {
    viewer: unknown = null;
    readonly documents: unknown[] = [];
    readonly destinations: unknown[] = [];
    constructor(readonly options: { eventBus: EventBus }) {}
    setViewer(viewer: unknown): void {
      this.viewer = viewer;
    }
    setDocument(document: unknown): void {
      this.documents.push(document);
    }
    addLinkAttributes(): void {}
    goToDestination(dest: unknown): Promise<void> {
      this.destinations.push(dest);
      return dest === "broken" ? Promise.reject(new Error("no destination")) : Promise.resolve();
    }
  }
  /** Records what the component sends to the find controller of PDF.js. */
  class PDFFindController {
    static last: PDFFindController | null = null;
    constructor(readonly options: { eventBus: EventBus }) {
      PDFFindController.last = this;
    }
  }
  class PDFViewer {
    static last: PDFViewer | null = null;
    readonly documents: unknown[] = [];
    currentScaleValue = "auto";
    pagesCount = 0;
    currentScale = 1;
    readonly updateScale = vi.fn();
    readonly update = vi.fn();
    private page = 1;
    constructor(
      readonly options: Record<string, unknown> & {
        eventBus: EventBus;
        linkService: PDFLinkService;
      },
    ) {
      PDFViewer.last = this;
      // jsdom does not scroll: the container keeps what is set.
      let top = 0;
      Object.defineProperty(options["container"], "scrollTop", {
        configurable: true,
        get: () => top,
        set: (value: number) => {
          top = value;
        },
      });
    }
    private readonly divs = new Map<number, HTMLDivElement>();
    /**
     * Pages of 1000 px with a gap of 10 px, as PDF.js lays out the column: a `.page` div each in
     * the page column, as PDF.js has them, which a spec fills with a text layer.
     */
    getPageView(index: number): { div: HTMLDivElement } | undefined {
      if (index < 0 || index >= this.pagesCount) return undefined;
      let div = this.divs.get(index);
      if (!div) {
        div = document.createElement("div");
        div.className = "page";
        div.dataset["pageNumber"] = String(index + 1);
        Object.defineProperty(div, "offsetTop", { value: index * 1010 + 10 });
        Object.defineProperty(div, "offsetHeight", { value: 1000 });
        (this.options["viewer"] as HTMLElement).append(div);
        this.divs.set(index, div);
      }
      return { div };
    }
    get linkService(): PDFLinkService {
      return this.options.linkService;
    }
    get currentPageNumber(): number {
      return this.page;
    }
    /** Like PDF.js: a new page is announced at once, then scrolled into view. */
    set currentPageNumber(page: number) {
      this.page = page;
      this.options.eventBus.dispatch("pagechanging", { pageNumber: page });
    }
    setDocument(document: unknown): void {
      this.documents.push(document);
      this.pagesCount = (document as { numPages?: number } | null)?.numPages ?? 0;
    }
  }
  return {
    EventBus,
    PDFFindController,
    PDFLinkService,
    PDFViewer,
    load: vi.fn(),
    openUrl: vi.fn(),
  };
});

vi.mock("../../core/pdf/pdfjs", async (actual) => ({
  ...(await actual<typeof PdfjsModule>()),
  loadPdfViewer: pdfjs.load,
}));
vi.mock("@tauri-apps/plugin-opener", () => ({ openUrl: pdfjs.openUrl }));

import { ShortcutService } from "../../core/commands/shortcut.service";
import type { Highlight, NewHighlight } from "../../core/file/backend";
import type { HighlightsSource } from "../../core/highlights/highlights-note.service";
import { HighlightsNoteService } from "../../core/highlights/highlights-note.service";
import { HighlightsService } from "../../core/highlights/highlights.service";
import type { HighlightTarget } from "../../core/highlights/highlights.service";
import { PdfFile } from "../../core/pdf/pdf-file";
import type { PdfPosition } from "../../core/pdf/pdf-position";
import { PdfService } from "../../core/pdf/pdf.service";
import type * as PdfjsModule from "../../core/pdf/pdfjs";
import { CURRENT_TAB, TabsService } from "../../core/tabs/tabs.service";
import type { Tab } from "../../core/tabs/tabs.service";
import { PDF_HIGHLIGHT_MESSAGES, PdfComponent } from "./pdf.component";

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

/** The shortcuts of the zoom commands, as the stub of the shortcut service answers them. */
const SHORTCUTS: Record<string, string> = {
  "zoom-out": "Control+-",
  "zoom-in": "Control+=",
  "zoom-reset": "Control+0",
};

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
    pdfjs.PDFFindController.last = null;
    pdfjs.load.mockReset().mockResolvedValue(pdfjs);
    pdfjs.openUrl.mockReset().mockResolvedValue(undefined);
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

  afterEach(() => {
    vi.unstubAllGlobals();
    document.body.replaceChildren();
  });

  const activeTab = signal<Tab | null>(null);
  /** The reading position of the PDF in the vault, as `PdfService` reads and writes it. */
  const positions = {
    position: vi.fn<(path: string) => Promise<PdfPosition | null>>(),
    savePosition: vi.fn<(path: string, position: PdfPosition) => void>(),
    flushPosition: vi.fn<(path: string) => void>(),
    locate: vi.fn<(path: string) => { root: string; rel: string } | null>(),
  };
  /** The highlights store, as `HighlightsService` offers it (#829). */
  const store = {
    list: vi.fn<(root: string, path: string) => Promise<Highlight[]>>(),
    add: vi.fn<(h: NewHighlight) => Promise<Highlight | null>>(),
    setComment: vi.fn<(id: string, comment: string) => Promise<Highlight | null>>(),
    remove: vi.fn<(h: Highlight, restored: (back: Highlight) => void) => Promise<boolean>>(),
    askComment: vi.fn<(header: string, comment?: string) => Promise<string | null>>(),
    inform: vi.fn<(text: string) => void>(),
  };
  const notes = { createNote: vi.fn(async (_source: HighlightsSource) => null) };
  beforeEach(() => {
    positions.position.mockReset().mockResolvedValue(null);
    positions.savePosition.mockReset();
    positions.flushPosition.mockReset();
    positions.locate.mockReset().mockReturnValue({ root: "v", rel: "Papers/doc.pdf" });
    store.list.mockReset().mockResolvedValue([]);
    store.add.mockReset();
    store.setComment.mockReset();
    store.remove.mockReset();
    store.askComment.mockReset();
    store.inform.mockReset();
    notes.createNote.mockClear();
  });

  async function render(file: PdfFile | null, { active = true } = {}) {
    const tab = { id: 7, pdf: signal(file) } as unknown as Tab;
    activeTab.set(active ? tab : null);
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      providers: [
        { provide: CURRENT_TAB, useValue: tab },
        { provide: TabsService, useValue: { activeTab } },
        {
          provide: ShortcutService,
          useValue: {
            keys: (id: string) => SHORTCUTS[id]?.split("+") ?? [],
            aria: (id: string) => SHORTCUTS[id] ?? null,
          },
        },
        { provide: PdfService, useValue: positions },
        { provide: HighlightsService, useValue: store },
        { provide: HighlightsNoteService, useValue: notes },
      ],
    });
    // Specs load no style files (`vitest.config.mts`).
    TestBed.overrideComponent(PdfComponent, { set: { styleUrl: undefined, styles: [] } });
    const fixture = TestBed.createComponent(PdfComponent);
    document.body.append(fixture.nativeElement);
    await settle(fixture);
    return { fixture, tab, el: fixture.nativeElement as HTMLElement };
  }

  it("shows the file name in the header", async () => {
    const { el } = await render(pdfFile());

    expect(el.querySelector("h1")?.textContent?.trim()).toBe("doc.pdf");
  });

  it("renders the document with PDFViewer: text layer and links on, forms and scripting off", async () => {
    const file = pdfFile();
    const { el } = await render(file);

    const options = viewer().options;
    expect(options["container"]).toBe(el.querySelector(".viewport"));
    expect(options["viewer"]).toBe(el.querySelector(".viewport > .pdfViewer"));
    expect(options).toMatchObject({
      textLayerMode: 1,
      annotationMode: 1,
      annotationEditorMode: -1,
      enableScripting: false,
    });
    expect(options["imageResourcesPath"]).toBe(new URL("pdfjs/images/", document.baseURI).href);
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

    const buttons = Array.from(el.querySelectorAll<HTMLElement>(".head .zoom button"));
    expect(buttons.map((b) => b.getAttribute("aria-label"))).toEqual([
      "Zoom out",
      "Zoom in",
      "Fit width",
    ]);
    expect(buttons.every((b) => b.textContent?.trim() === "")).toBe(true);
    expect(el.querySelector(".head .zoom hx-toggle-button")).not.toBeNull();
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

    // Pressed again, it keeps the zoom that the fit shows.
    await scaled(1.37);
    button("Fit width").click();
    await settle(fixture);
    expect(file.zoom()).toBe(137);
    expect(button("Fit width").getAttribute("aria-pressed")).toBe("false");
  });

  it("names the shortcuts of the zoom commands in the buttons", async () => {
    const { el } = await zoomable();
    const keys = (host: string) =>
      el.querySelector(`.head .${host}`)?.getAttribute("aria-keyshortcuts") ?? "";
    expect(keys("zoom-out")).toBe("Control+-");
    expect(keys("zoom-in")).toBe("Control+=");
    expect(keys("fit-width")).toBe("Control+0");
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

  it("exposes goToDestination on the tab, through the link service", async () => {
    const file = pdfFile();
    await render(file);
    const links = viewer().linkService as unknown as { destinations: unknown[] };
    const dest = [{ num: 1, gen: 0 }, { name: "Fit" }];
    file.viewer()!.goToDestination(dest);
    file.viewer()!.goToDestination("chapter");
    // A destination that fails to resolve is ignored.
    expect(() => file.viewer()!.goToDestination("broken")).not.toThrow();
    expect(links.destinations).toEqual([dest, "chapter", "broken"]);
  });

  describe("reading position", () => {
    const container = () => viewer().options["container"] as HTMLElement;
    const scrollTo = (top: number, pageNumber: number) => {
      container().scrollTop = top;
      viewer().options.eventBus.dispatch("updateviewarea", { location: { pageNumber } });
    };

    it("opens the saved page and place, read by the path of the tab", async () => {
      positions.position.mockResolvedValue({ page: 3, offset: 0.25 });
      const file = pdfFile();
      await render(file);

      viewer().options.eventBus.dispatch("pagesinit");

      expect(positions.position).toHaveBeenCalledWith("/v/Papers/doc.pdf");
      expect(viewer().currentPageNumber).toBe(3);
      expect(file.page()).toBe(3);
      expect(container().scrollTop).toBe(2 * 1010 + 10 + 250);
    });

    it("opens at the start without a saved position", async () => {
      await render(pdfFile());

      viewer().options.eventBus.dispatch("pagesinit");

      expect(viewer().currentPageNumber).toBe(1);
      expect(container().scrollTop).toBe(0);
    });

    it("opens a page beyond the page count at the last page", async () => {
      positions.position.mockResolvedValue({ page: 9, offset: 0.5 });
      await render(pdfFile());

      viewer().options.eventBus.dispatch("pagesinit");

      expect(viewer().currentPageNumber).toBe(4);
      expect(container().scrollTop).toBe(3 * 1010 + 10);
    });

    it("writes nothing for the restore, only for a new position in view", async () => {
      positions.position.mockResolvedValue({ page: 2, offset: 0.5 });
      const file = pdfFile();
      await render(file);
      const bus = viewer().options.eventBus;

      // Before the restore, a view update writes nothing.
      scrollTo(0, 1);
      bus.dispatch("pagesinit");
      bus.dispatch("updateviewarea", { location: { pageNumber: 2 } });
      expect(positions.savePosition).not.toHaveBeenCalled();

      scrollTo(2 * 1010 + 10 + 100, 3);
      expect(positions.savePosition).toHaveBeenCalledExactlyOnceWith("/v/Papers/doc.pdf", {
        page: 3,
        offset: 0.1,
      });
      expect(file.position).toEqual({ page: 3, offset: 0.1 });
      scrollTo(2 * 1010 + 10 + 100, 3);
      expect(positions.savePosition).toHaveBeenCalledTimes(1);
    });

    it("keeps the share of the page, not pixels, when the zoom or the width changes", async () => {
      await render(pdfFile());
      const v = viewer();
      v.options.eventBus.dispatch("pagesinit");
      scrollTo(1010 + 10 + 400, 2);

      // The pages are twice as tall; PDF.js keeps the place in view.
      v.getPageView = (index: number) =>
        index < 4 ? { div: { offsetTop: index * 2020 + 20, offsetHeight: 2000 } } : undefined;
      scrollTo(2020 + 20 + 800, 2);

      expect(positions.savePosition).toHaveBeenCalledTimes(1);
      expect(positions.savePosition).toHaveBeenLastCalledWith("/v/Papers/doc.pdf", {
        page: 2,
        offset: 0.4,
      });
    });

    it("flushes the position when the tab closes or is hidden", async () => {
      const { fixture } = await render(pdfFile());

      fixture.destroy();

      expect(positions.flushPosition).toHaveBeenCalledWith("/v/Papers/doc.pdf");
    });

    it("opens a tab shown again at the last position in view without reading the file again", async () => {
      positions.position.mockResolvedValue({ page: 2, offset: 0 });
      const file = pdfFile();
      const first = await render(file);
      viewer().options.eventBus.dispatch("pagesinit");
      scrollTo(2 * 1010 + 10 + 500, 3);
      first.fixture.destroy();

      await render(file);
      viewer().options.eventBus.dispatch("pagesinit");

      expect(positions.position).toHaveBeenCalledTimes(1);
      expect(viewer().currentPageNumber).toBe(3);
      expect(container().scrollTop).toBe(2 * 1010 + 10 + 500);
      expect(positions.savePosition).toHaveBeenCalledTimes(1);
    });

    it("builds no viewer when the tab closes while the position is read", async () => {
      let read!: (position: PdfPosition | null) => void;
      positions.position.mockReturnValue(new Promise((resolve) => (read = resolve)));
      const file = pdfFile();
      const { fixture } = await render(file);

      fixture.destroy();
      read({ page: 2, offset: 0 });
      await new Promise((resolve) => setTimeout(resolve));

      expect(pdfjs.PDFViewer.last).toBeNull();
      expect(file.position).toBeUndefined();
    });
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

  describe("page navigation", () => {
    const field = (el: HTMLElement) =>
      el.querySelector<HTMLInputElement>('input[aria-label="Page number"]')!;
    const button = (el: HTMLElement, name: string) =>
      el.querySelector<HTMLButtonElement>(`button[aria-label="${name}"]`)!;

    async function shown(file = pdfFile()) {
      const rendered = await render(file);
      viewer().options.eventBus.dispatch("pagesinit");
      await settle(rendered.fixture);
      return { ...rendered, file };
    }

    async function type(
      fixture: ComponentFixture<PdfComponent>,
      input: HTMLInputElement,
      text: string,
    ) {
      input.value = text;
      input.dispatchEvent(new Event("change"));
      await settle(fixture);
    }

    it("shows the current page and the page count", async () => {
      const { el } = await shown();

      expect(field(el).value).toBe("1");
      expect(el.querySelector(".count")?.textContent?.trim()).toBe("/ 4");
      expect(button(el, "Previous page").disabled).toBe(true);
      expect(button(el, "Next page").disabled).toBe(false);
    });

    it("turns the page with previous and next, up to the ends of the document", async () => {
      const { el, fixture, file } = await shown();

      button(el, "Next page").click();
      await settle(fixture);
      expect(viewer().currentPageNumber).toBe(2);
      expect(field(el).value).toBe("2");
      expect(button(el, "Previous page").disabled).toBe(false);

      button(el, "Previous page").click();
      await settle(fixture);
      expect(viewer().currentPageNumber).toBe(1);

      file.viewer()!.goToPage(4);
      await settle(fixture);
      expect(button(el, "Next page").disabled).toBe(true);
    });

    it("follows the scrolling", async () => {
      const { el, fixture } = await shown();

      viewer().options.eventBus.dispatch("pagechanging", { pageNumber: 3 });
      await settle(fixture);

      expect(field(el).value).toBe("3");
    });

    it("goes to the page typed into the field", async () => {
      const { el, fixture } = await shown();

      await type(fixture, field(el), " 3 ");

      expect(viewer().currentPageNumber).toBe(3);
      expect(field(el).value).toBe("3");
    });

    it.each(["abc", "0", "5", "2.5", "-1", ""])(
      "restores the current page after the invalid input %j",
      async (text) => {
        const { el, fixture } = await shown();
        viewer().currentPageNumber = 2;
        await settle(fixture);

        await type(fixture, field(el), text);

        expect(viewer().currentPageNumber).toBe(2);
        expect(field(el).value).toBe("2");
      },
    );

    it("goes with Enter and restores the page with Escape and when the field loses the focus", async () => {
      const { el, fixture } = await shown();
      const input = field(el);

      input.value = "4";
      input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
      await settle(fixture);
      expect(viewer().currentPageNumber).toBe(4);

      input.value = "2";
      input.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
      expect(input.value).toBe("4");

      input.value = "1";
      input.dispatchEvent(new Event("blur"));
      expect(input.value).toBe("4");
      expect(viewer().currentPageNumber).toBe(4);
    });
  });

  describe("keys", () => {
    function press(target: Element, key: string, init: KeyboardEventInit = {}): KeyboardEvent {
      const event = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...init });
      target.dispatchEvent(event);
      return event;
    }

    async function shown() {
      const rendered = await render(pdfFile());
      viewer().options.eventBus.dispatch("pagesinit");
      return { ...rendered, pages: rendered.el.querySelector(".viewport")! };
    }

    it.each([
      ["PageDown", 2, 3],
      ["ArrowRight", 2, 3],
      ["PageUp", 2, 1],
      ["ArrowLeft", 2, 1],
      ["Home", 3, 1],
      ["End", 2, 4],
      ["PageUp", 1, 1],
      ["PageDown", 4, 4],
    ])("%s on page %i shows page %i", async (key, from, to) => {
      const { pages } = await shown();
      viewer().currentPageNumber = from;

      const event = press(pages, key);

      expect(event.defaultPrevented).toBe(true);
      expect(viewer().currentPageNumber).toBe(to);
    });

    it.each(["ArrowDown", "ArrowUp", " ", "a"])("leaves %j to the scrolled column", async (key) => {
      const { pages } = await shown();

      const event = press(pages, key);

      expect(event.defaultPrevented).toBe(false);
      expect(viewer().currentPageNumber).toBe(1);
    });

    it.each([{ ctrlKey: true }, { altKey: true }, { metaKey: true }])(
      "leaves a key with %o alone",
      async (modifier) => {
        const { pages } = await shown();

        const event = press(pages, "End", modifier);

        expect(event.defaultPrevented).toBe(false);
        expect(viewer().currentPageNumber).toBe(1);
      },
    );

    it("leaves the keys typed into the page field alone", async () => {
      const { el } = await shown();
      const input = el.querySelector("input")!;

      for (const key of ["Home", "End", "ArrowLeft", "ArrowRight"])
        expect(press(input, key).defaultPrevented).toBe(false);
      expect(viewer().currentPageNumber).toBe(1);
    });

    it("gives the page area the focus when the tab is active", async () => {
      const { el } = await shown();

      expect(document.activeElement).toBe(el.querySelector(".viewport"));
    });

    it("leaves the focus where it is when the tab is not active", async () => {
      const outside = document.createElement("button");
      document.body.append(outside);
      outside.focus();

      await render(pdfFile(), { active: false });

      expect(document.activeElement).toBe(outside);
    });
  });

  describe("links", () => {
    it("gives the viewer a link service on the document", async () => {
      const file = pdfFile();
      await render(file);
      const links = viewer().linkService;

      expect(links).toBeInstanceOf(pdfjs.PDFLinkService);
      expect(links.options.eventBus).toBe(viewer().options.eventBus);
      expect(links.viewer).toBe(viewer());
      expect(links.documents).toEqual([file.document]);
    });

    it("opens an external link with the system opener", async () => {
      await render(pdfFile());
      const link = document.createElement("a");

      // The service of `pdf-links.ts` (its own spec covers it) over the mocked class of PDF.js.
      viewer().linkService.addLinkAttributes(link, "https://example.com/");
      link.click();

      expect(pdfjs.openUrl).toHaveBeenCalledWith("https://example.com/");
    });

    it("never follows a link of the pages, neither by a click nor by the middle button", async () => {
      const { el } = await render(pdfFile());
      const layer = document.createElement("div");
      layer.className = "annotationLayer";
      const link = document.createElement("a");
      link.href = "https://example.com/";
      layer.append(link);
      el.querySelector(".pdfViewer")!.append(layer);

      for (const type of ["click", "auxclick"]) {
        const event = new MouseEvent(type, { bubbles: true, cancelable: true, button: 1 });
        link.dispatchEvent(event);
        expect(event.defaultPrevented).toBe(true);
      }
    });

    it("takes the document from the link service when the tab is hidden", async () => {
      const file = pdfFile();
      const { fixture } = await render(file);
      const links = viewer().linkService;

      fixture.destroy();

      expect(links.documents).toEqual([file.document, null]);
    });
  });
  describe("find", () => {
    /** The events the controller of PDF.js would get on the bus. */
    function listen() {
      const found: Record<string, unknown>[] = [];
      let closed = 0;
      const bus = viewer().options.eventBus;
      bus.on("find", (e) => found.push(e));
      bus.on("findbarclose", () => closed++);
      return { found, closed: () => closed, bus };
    }
    const bar = (el: HTMLElement) => el.querySelector<HTMLElement>(".find-bar");
    const type = (el: HTMLElement, text: string) => {
      const input = el.querySelector<HTMLInputElement>(".find-input")!;
      input.value = text;
      input.dispatchEvent(new Event("input"));
    };
    const key = (el: HTMLElement, init: KeyboardEventInit) =>
      bar(el)!.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, ...init }));

    it("gives the viewer a find controller and has no bar until it is opened", async () => {
      const { el } = await render(pdfFile());

      expect(viewer().options["findController"]).toBe(pdfjs.PDFFindController.last);
      expect(bar(el)).toBeNull();
    });

    it("opens the bar through the handle, labelled like the one of the viewer", async () => {
      const file = pdfFile();
      const { fixture, el } = await render(file);

      file.viewer()!.openFind();
      await settle(fixture);

      expect(bar(el)?.getAttribute("role")).toBe("search");
      expect(el.querySelector(".find-input")?.getAttribute("aria-label")).toBe("Find in PDF");
      expect(el.querySelector('[aria-label="Previous match"]')).not.toBeNull();
      expect(el.querySelector('[aria-label="Next match"]')).not.toBeNull();
      expect(el.querySelector('[aria-label="Close find bar"]')).not.toBeNull();
      expect(document.activeElement).toBe(el.querySelector(".find-input"));
    });

    it("searches case-insensitively with highlights and steps with Enter, Shift+Enter and the buttons", async () => {
      const file = pdfFile();
      const { fixture, el } = await render(file);
      const { found } = listen();
      file.viewer()!.openFind();
      await settle(fixture);

      type(el, "Hello");
      key(el, { key: "Enter" });
      key(el, { key: "Enter", shiftKey: true });
      el.querySelector<HTMLElement>('[aria-label="Next match"]')!.click();
      el.querySelector<HTMLElement>('[aria-label="Previous match"]')!.click();

      expect(found.slice(-5).map((e) => [e["type"], e["findPrevious"]])).toEqual([
        ["", false],
        ["again", false],
        ["again", true],
        ["again", false],
        ["again", true],
      ]);
      expect(found.at(-1)).toMatchObject({
        query: "Hello",
        caseSensitive: false,
        highlightAll: true,
        entireWord: false,
      });
    });

    it("toggles the case", async () => {
      const file = pdfFile();
      const { fixture, el } = await render(file);
      const { found } = listen();
      file.viewer()!.openFind();
      await settle(fixture);
      type(el, "a");

      el.querySelector<HTMLElement>('[aria-label="Match case"]')!.click();
      await settle(fixture);

      expect(found.at(-1)).toMatchObject({ type: "casesensitivitychange", caseSensitive: true });
      expect(el.querySelector('[aria-label="Match case"]')?.getAttribute("aria-pressed")).toBe(
        "true",
      );
    });

    it("shows the current and the total count, and a count of zero without error", async () => {
      const file = pdfFile();
      const { fixture, el } = await render(file);
      const { bus } = listen();
      file.viewer()!.openFind();
      await settle(fixture);
      const status = () => el.querySelector(".find-count")?.textContent?.trim();

      type(el, "x");
      bus.dispatch("updatefindmatchescount", { matchesCount: { current: 2, total: 7 } });
      await settle(fixture);
      expect(status()).toBe("2 / 7");

      bus.dispatch("updatefindcontrolstate", { state: 1, matchesCount: { current: 0, total: 0 } });
      await settle(fixture);
      expect(status()).toBe("No matches");
      expect(el.querySelector(".error")).toBeNull();
    });

    it("shows nothing while the search runs and for an empty query", async () => {
      const file = pdfFile();
      const { fixture, el } = await render(file);
      const { bus } = listen();
      file.viewer()!.openFind();
      await settle(fixture);
      const status = () => el.querySelector(".find-count")?.textContent?.trim();

      expect(status()).toBe("");
      type(el, "x");
      bus.dispatch("updatefindcontrolstate", { state: 3, matchesCount: { current: 0, total: 0 } });
      await settle(fixture);
      expect(status()).toBe("");
    });

    it("closes with Escape and the button, and tells the controller to remove the highlights", async () => {
      const file = pdfFile();
      const { fixture, el } = await render(file);
      const events = listen();
      file.viewer()!.openFind();
      await settle(fixture);

      key(el, { key: "Escape" });
      await settle(fixture);
      expect(bar(el)).toBeNull();
      expect(events.closed()).toBe(1);

      file.viewer()!.openFind();
      await settle(fixture);
      el.querySelector<HTMLElement>('[aria-label="Close find bar"]')!.click();
      await settle(fixture);
      expect(bar(el)).toBeNull();
      expect(events.closed()).toBe(2);
    });

    it("keeps the page keys out of the field", async () => {
      const file = pdfFile();
      const { fixture, el } = await render(file);
      file.viewer()!.openFind();
      await settle(fixture);
      const input = el.querySelector<HTMLInputElement>(".find-input")!;

      input.dispatchEvent(new KeyboardEvent("keydown", { key: "End", bubbles: true }));

      expect(viewer().currentPageNumber).toBe(1);
    });

    it("opens with the bar closed when the tab is shown again", async () => {
      const file = pdfFile();
      const first = await render(file);
      file.viewer()!.openFind();
      await settle(first.fixture);
      first.fixture.destroy();

      const { el } = await render(file);

      expect(bar(el)).toBeNull();
    });
  });

  describe("highlights (#829)", () => {
    const original = Range.prototype.getClientRects;
    const bus = () => viewer().options.eventBus;
    const highlights = () => (tabFile!.viewer()!.highlights as HighlightTarget)!;
    let tabFile: PdfFile | null = null;

    afterEach(() => {
      Range.prototype.getClientRects = original;
      vi.restoreAllMocks();
      document.getSelection()?.removeAllRanges();
      tabFile = null;
    });

    /** A stored highlight of the PDF. */
    function stored(id: string, quote: string, extra: Partial<Highlight> = {}): Highlight {
      return {
        id,
        kind: "pdf",
        root: "v",
        path: "Papers/doc.pdf",
        created: "2026-12-02T11:15:00+01:00",
        cfi: null,
        url: null,
        page: 1,
        prefix: "",
        suffix: "",
        quote,
        comment: "",
        ...extra,
      };
    }

    /** The text of each page as `getTextContent()` gives it; a page without one is a scan. */
    function file(texts: Record<number, string[]> = {}): PdfFile {
      const destroy = vi.fn(async () => undefined);
      const getPage = vi.fn(async (n: number) => ({
        getTextContent: async () => ({
          items: (texts[n] ?? []).map((str) => ({ str, hasEOL: true })),
        }),
      }));
      tabFile = new PdfFile("/v/Papers/doc.pdf", {
        numPages: 4,
        loadingTask: { destroy },
        getPage,
      } as never);
      return tabFile;
    }

    /**
     * jsdom lays nothing out: a text layer is 400 × 800 px, the pages 600 px high in view, a
     * range of a text node one line 10 px high and 5 px per character, a drawn highlight 900 px
     * below the top of the view.
     */
    function layout(): void {
      vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (
        this: HTMLElement,
      ) {
        if (this.classList.contains("textLayer")) return new DOMRect(100, 50, 400, 800);
        if (this.classList.contains("viewport")) return new DOMRect(0, 0, 800, 600);
        if (this.dataset["highlight"]) return new DOMRect(125, 900, 45, 10);
        return new DOMRect(0, 0, 0, 0);
      });
      Range.prototype.getClientRects = function (this: Range) {
        const rect = new DOMRect(
          100 + this.startOffset * 5,
          50,
          (this.endOffset - this.startOffset) * 5,
          10,
        );
        return [rect] as unknown as DOMRectList;
      };
    }

    /** PDF.js draws the text layer of a page: a span per line. */
    function drawText(page: number, lines: string[]): HTMLElement {
      const div = viewer().getPageView(page - 1)!.div;
      const layer = document.createElement("div");
      layer.className = "textLayer";
      for (const line of lines) {
        const span = document.createElement("span");
        span.textContent = line;
        layer.append(span, document.createElement("br"));
      }
      div.replaceChildren(layer);
      bus().dispatch("textlayerrendered", { pageNumber: page });
      return layer;
    }

    /** Selects characters `from` to `to` of the text of the span `line` of a page. */
    function selectText(page: number, line: number, from: number, to: number, toPage = page): void {
      const span = (p: number) =>
        viewer()
          .getPageView(p - 1)!
          .div.querySelectorAll(".textLayer span")[line]!.firstChild!;
      const range = document.createRange();
      range.setStart(span(page), from);
      range.setEnd(span(toPage), to);
      document.getSelection()!.removeAllRanges();
      document.getSelection()!.addRange(range);
    }

    const marks = (page: number) =>
      [
        ...viewer()
          .getPageView(page - 1)!
          .div.querySelectorAll<HTMLElement>(".nixe-highlights > [data-highlight]"),
      ].map((m) => m.dataset["highlight"]);

    const TEXT = ["Emma Woodhouse, handsome, clever, and rich"];

    it("loads the highlights by root and path and draws each page once, also when it is drawn again", async () => {
      layout();
      store.list.mockResolvedValue([
        stored("a", "Woodhouse"),
        stored("b", "rich", { page: 2 }),
        { ...stored("c", "Emma"), kind: "epub" },
      ]);
      const { fixture } = await render(file());
      bus().dispatch("pagesinit");
      await settle(fixture);

      expect(store.list).toHaveBeenCalledWith("v", "Papers/doc.pdf");
      drawText(1, TEXT);
      drawText(2, TEXT);
      expect(marks(1)).toEqual(["a"]);
      expect(marks(2)).toEqual(["b"]);
      // A zoom or a scroll back draws the page again: still one layer, one mark.
      bus().dispatch("pagerendered", { pageNumber: 1 });
      bus().dispatch("textlayerrendered", { pageNumber: 1 });
      const div = viewer().getPageView(0)!.div;
      expect(div.querySelectorAll(".nixe-highlights")).toHaveLength(1);
      expect(marks(1)).toEqual(["a"]);
    });

    it("draws the highlights of pages that PDF.js drew before they were loaded", async () => {
      layout();
      let loaded!: (list: Highlight[]) => void;
      store.list.mockReturnValue(new Promise((resolve) => (loaded = resolve)));
      const { fixture } = await render(file());
      drawText(1, TEXT);
      expect(marks(1)).toEqual([]);
      loaded([stored("a", "Woodhouse")]);
      await settle(fixture);
      expect(marks(1)).toEqual(["a"]);
    });

    it("loads no highlights for a PDF outside every root", async () => {
      positions.locate.mockReturnValue(null);
      await render(file());
      expect(store.list).not.toHaveBeenCalled();
    });

    it("highlights the selection of a page with its page and text quote, and draws it", async () => {
      layout();
      const { fixture } = await render(file());
      drawText(1, TEXT);
      selectText(1, 0, 5, 14);
      store.add.mockImplementation(async (h) => stored("new", h.quote, { ...h, comment: "" }));

      await highlights().highlightSelection(false);
      await settle(fixture);

      expect(store.add).toHaveBeenCalledExactlyOnceWith({
        kind: "pdf",
        root: "v",
        path: "Papers/doc.pdf",
        page: 1,
        prefix: "Emma ",
        suffix: ", handsome, clever, and rich",
        quote: "Woodhouse",
        comment: "",
      });
      expect(document.getSelection()!.isCollapsed).toBe(true);
      expect(marks(1)).toEqual(["new"]);
    });

    it("asks for the comment first; Cancel writes nothing", async () => {
      layout();
      await render(file());
      drawText(1, TEXT);
      selectText(1, 0, 5, 14);
      store.askComment.mockResolvedValueOnce(null).mockResolvedValueOnce("Note");
      store.add.mockImplementation(async (h) => stored("new", h.quote));

      await highlights().highlightSelection(true);
      expect(store.add).not.toHaveBeenCalled();
      await highlights().highlightSelection(true);
      expect(store.askComment).toHaveBeenCalledWith("Highlight with comment");
      expect(store.add).toHaveBeenCalledWith(expect.objectContaining({ comment: "Note" }));
    });

    it("keeps the selection of the pages when the palette or a menu takes the focus", async () => {
      layout();
      const { el } = await render(file());
      drawText(1, TEXT);
      selectText(1, 0, 5, 14);
      document.dispatchEvent(new Event("selectionchange"));
      // The palette takes the selection away from the pages.
      document.getSelection()!.selectAllChildren(el.querySelector("h1")!);
      document.dispatchEvent(new Event("selectionchange"));
      store.add.mockImplementation(async (h) => stored("new", h.quote));

      await highlights().highlightSelection(false);
      expect(store.add).toHaveBeenCalledWith(expect.objectContaining({ quote: "Woodhouse" }));

      // Used once; a caret in the pages forgets a selection.
      store.add.mockClear();
      await highlights().highlightSelection(false);
      expect(store.add).not.toHaveBeenCalled();
      selectText(1, 0, 5, 14);
      document.dispatchEvent(new Event("selectionchange"));
      selectText(1, 0, 3, 3);
      document.dispatchEvent(new Event("selectionchange"));
      await highlights().highlightSelection(false);
      expect(store.add).not.toHaveBeenCalled();
    });

    it("draws nothing when the write fails", async () => {
      layout();
      await render(file());
      drawText(1, TEXT);
      selectText(1, 0, 5, 14);
      store.add.mockResolvedValue(null);
      await highlights().highlightSelection(false);
      expect(marks(1)).toEqual([]);
    });

    it("refuses a selection across pages", async () => {
      layout();
      await render(file());
      drawText(1, TEXT);
      drawText(2, TEXT);
      selectText(1, 0, 5, 4, 2);
      await highlights().highlightSelection(false);
      expect(store.inform).toHaveBeenCalledWith(PDF_HIGHLIGHT_MESSAGES.acrossPages);
      expect(store.add).not.toHaveBeenCalled();
    });

    it("says why without a selection: a page without text is a scan", async () => {
      layout();
      const tab = file({ 2: ["Some text"] });
      await render(tab);
      // Page 1, at the top of the view, has no text layer: a scanned page.
      drawText(1, []);
      await highlights().highlightSelection(false);
      expect(store.inform).toHaveBeenLastCalledWith(PDF_HIGHLIGHT_MESSAGES.noText);
      tab.page.set(2);
      await highlights().highlightSelection(false);
      expect(store.inform).toHaveBeenLastCalledWith(PDF_HIGHLIGHT_MESSAGES.noSelection);
      expect(store.add).not.toHaveBeenCalled();
    });

    it("refuses a PDF outside every root", async () => {
      layout();
      await render(file());
      positions.locate.mockReturnValue(null);
      drawText(1, TEXT);
      selectText(1, 0, 5, 14);
      await highlights().highlightSelection(false);
      await highlights().createNoteFromHighlights();
      expect(store.inform).toHaveBeenCalledWith(PDF_HIGHLIGHT_MESSAGES.outsideRoots);
      expect(store.add).not.toHaveBeenCalled();
      expect(notes.createNote).not.toHaveBeenCalled();
    });

    it("edits the comment of the highlight that the selection overlaps", async () => {
      layout();
      store.list.mockResolvedValue([stored("a", "Woodhouse", { comment: "Old" })]);
      const { fixture } = await render(file());
      await settle(fixture);
      drawText(1, TEXT);
      store.askComment.mockResolvedValue("New");
      store.setComment.mockResolvedValue(stored("a", "Woodhouse", { comment: "New" }));

      selectText(1, 0, 0, 4);
      await highlights().editHighlightComment();
      expect(store.inform).toHaveBeenCalledWith(PDF_HIGHLIGHT_MESSAGES.noHighlight);

      selectText(1, 0, 10, 20);
      await highlights().editHighlightComment();
      expect(store.askComment).toHaveBeenCalledWith("Edit highlight comment", "Old");
      expect(store.setComment).toHaveBeenCalledWith("a", "New");
    });

    it("removes the highlight that the selection overlaps; Undo draws it again", async () => {
      layout();
      store.list.mockResolvedValue([stored("a", "Woodhouse")]);
      const { fixture } = await render(file());
      await settle(fixture);
      drawText(1, TEXT);
      let undo!: (back: Highlight) => void;
      store.remove.mockImplementation(async (_h, restored) => {
        undo = restored;
        return true;
      });

      selectText(1, 0, 6, 8);
      await highlights().removeHighlight();
      expect(store.remove).toHaveBeenCalledWith(expect.objectContaining({ id: "a" }), undo);
      expect(marks(1)).toEqual([]);
      undo(stored("b", "Woodhouse"));
      expect(marks(1)).toEqual(["b"]);
    });

    it("keeps the drawing when the removal fails", async () => {
      layout();
      store.list.mockResolvedValue([stored("a", "Woodhouse")]);
      const { fixture } = await render(file());
      await settle(fixture);
      drawText(1, TEXT);
      store.remove.mockResolvedValue(false);
      selectText(1, 0, 6, 8);
      await highlights().removeHighlight();
      expect(marks(1)).toEqual(["a"]);
    });

    it("opens the highlight entries on a right click on a selection and on a highlight", async () => {
      layout();
      store.list.mockResolvedValue([stored("a", "Woodhouse", { comment: "Mine" })]);
      const { fixture, el } = await render(file());
      await settle(fixture);
      const layer = drawText(1, TEXT);
      const labels = () =>
        (fixture.componentInstance as unknown as { menuItems: () => HxMenuItem[] })
          .menuItems()
          .map((i) => (i.separator ? "-" : i.label));

      // On the highlight, without a selection: its comment comes first.
      const onMark = new MouseEvent("contextmenu", {
        bubbles: true,
        cancelable: true,
        clientX: 130,
        clientY: 905,
      });
      layer.firstElementChild!.dispatchEvent(onMark);
      expect(onMark.defaultPrevented).toBe(true);
      expect(labels()).toEqual(["Mine", "Edit comment", "Remove highlight"]);

      // On a selection that is in no highlight.
      selectText(1, 0, 30, 36);
      const onText = new MouseEvent("contextmenu", { bubbles: true, cancelable: true });
      layer.firstElementChild!.dispatchEvent(onText);
      expect(labels()).toEqual(["Highlight", "Highlight with comment"]);

      // Outside the pages the WebView keeps its menu.
      document.getSelection()!.removeAllRanges();
      const outside = new MouseEvent("contextmenu", { bubbles: true, cancelable: true });
      el.querySelector("h1")!.dispatchEvent(outside);
      expect(outside.defaultPrevented).toBe(false);
    });

    it("returns the focus to the viewer when the menu closes, unless it is elsewhere", async () => {
      layout();
      const { fixture, el } = await render(file());
      await settle(fixture);
      const component = fixture.componentInstance as unknown as { restoreFocus(): void };
      const tick = () => new Promise((done) => setTimeout(done));
      (document.activeElement as HTMLElement | null)?.blur();
      component.restoreFocus();
      await tick();
      expect(document.activeElement).toBe(el.querySelector(".viewport"));

      // A dialog or a field that has the focus keeps it.
      const other = document.createElement("button");
      document.body.append(other);
      other.focus();
      component.restoreFocus();
      await tick();
      expect(document.activeElement).toBe(other);
      other.remove();
    });

    it("opens the entries of a highlight on a click, not on a click that ends a selection", async () => {
      layout();
      store.list.mockResolvedValue([stored("a", "Woodhouse")]);
      const { fixture } = await render(file());
      await settle(fixture);
      const layer = drawText(1, TEXT);
      const items = (fixture.componentInstance as unknown as { menuItems: () => HxMenuItem[] })
        .menuItems;
      const click = () =>
        layer.firstElementChild!.dispatchEvent(
          new MouseEvent("click", { bubbles: true, clientX: 130, clientY: 905 }),
        );
      selectText(1, 0, 0, 4);
      click();
      expect(items()).toEqual([]);
      document.getSelection()!.removeAllRanges();
      click();
      expect(items().map((i) => i.label)).toEqual([
        "No comment",
        "Edit comment",
        "Remove highlight",
      ]);
    });

    it("offers every entry in the header menu", async () => {
      const { fixture, el } = await render(file());
      el.querySelector<HTMLButtonElement>("button.highlight-menu")!.click();
      const items = (fixture.componentInstance as unknown as { menuItems: () => HxMenuItem[] })
        .menuItems()
        .filter((i) => !i.separator);
      expect(el.querySelector("button.highlight-menu")?.getAttribute("aria-label")).toBe(
        "Highlights",
      );
      expect(items.map((i) => i.label)).toEqual([
        "Highlight",
        "Highlight with comment",
        "Edit comment",
        "Remove highlight",
        "Create note from highlights",
      ]);
    });

    it("goes to the passage of a passage link over the saved position", async () => {
      layout();
      positions.position.mockResolvedValue({ page: 4, offset: 0.5 });
      const target = stored("a", "Woodhouse", { page: 3 });
      store.list.mockResolvedValue([target]);
      const tab = file();
      tab.target = target;
      const { fixture } = await render(tab);
      await settle(fixture);
      bus().dispatch("pagesinit");

      expect(viewer().currentPageNumber).toBe(3);
      expect(tab.target).toBeNull();
      const top = container().scrollTop;
      drawText(3, TEXT);
      expect(marks(3)).toEqual(["a"]);
      // The passage is brought to a third of the view.
      expect(container().scrollTop).toBe(top + 900 - 200);
    });

    it("goes to the passage when the PDF is shown already", async () => {
      layout();
      const target = stored("a", "rich", { page: 2 });
      store.list.mockResolvedValue([target]);
      const tab = file();
      const { fixture } = await render(tab);
      await settle(fixture);
      bus().dispatch("pagesinit");
      drawText(2, TEXT);
      const top = container().scrollTop;

      tab.target = target;
      tab.viewer()!.showTarget();
      expect(viewer().currentPageNumber).toBe(2);
      expect(container().scrollTop).toBe(top + 700);
    });

    it("writes the note of the highlights with the place of each on its page", async () => {
      const tab = file({ 1: ["first second third"], 2: ["other"] });
      await render(tab);
      await highlights().createNoteFromHighlights();

      const source = notes.createNote.mock.calls[0]![0];
      expect(source).toMatchObject({
        kind: "pdf",
        root: "v",
        path: "Papers/doc.pdf",
        title: "doc.pdf",
      });
      const positionsOf = await source.positions!([
        stored("a", "third"),
        stored("b", "first"),
        stored("c", "gone"),
        stored("d", "other", { page: 2 }),
      ]);
      expect([...positionsOf]).toEqual([
        ["a", 13],
        ["b", 0],
        ["d", 0],
      ]);
    });

    function container(): HTMLElement {
      return viewer().options["container"] as HTMLElement;
    }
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
