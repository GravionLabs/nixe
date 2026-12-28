// @vitest-environment jsdom
import "@angular/compiler";
import { TestBed } from "@angular/core/testing";
import { BrowserTestingModule, platformBrowserTesting } from "@angular/platform-browser/testing";
import type { Mock } from "vitest";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@tauri-apps/plugin-dialog", () => ({ open: vi.fn() }));

import { fakeBackend } from "../../../testing/fake-backend";
import type { FakeBackend } from "../../../testing/fake-backend";
import { backend } from "../file/backend";
import type { Highlight } from "../file/backend";
import { HighlightsService } from "../highlights/highlights.service";
import { SettingsService } from "../settings/settings.service";
import { MAX_TABS } from "../tabs/layout";
import { PDF_OPENER } from "../tabs/pdf-opener";
import { ACTIVE_TAB_PROVIDERS, TabsService } from "../tabs/tabs.service";
import { PdfFile } from "./pdf-file";
import { PdfTabsService } from "./pdf-tabs.service";
import { PdfService } from "./pdf.service";

describe("PdfTabsService", () => {
  let tabs: TabsService;
  let pdfTabs: PdfTabsService;
  let fake: FakeBackend;

  beforeAll(() => {
    TestBed.initTestEnvironment(BrowserTestingModule, platformBrowserTesting());
  });

  afterEach(() => fake.verify());

  const answer = (highlight: unknown) =>
    fake.answer({ getHighlight: async () => highlight as Highlight | null });
  const notice = () => TestBed.inject(HighlightsService).notice()?.text;

  /** A stand-in for PDF.js: a document that counts how often it is destroyed. */
  const fakeDocument = () => {
    const destroy = vi.fn(async () => undefined);
    return { numPages: 3, destroy, loadingTask: { destroy } };
  };
  type FakeDocument = ReturnType<typeof fakeDocument>;
  let pdfs: {
    tabSupported: boolean;
    load: Mock<(path: string) => Promise<PdfFile>>;
    openWithSystem: Mock<(path: string) => Promise<void>>;
    locate: Mock<(path: string) => { root: string; rel: string } | null>;
  };
  /** True when the tab let go of the document and the document was destroyed exactly once. */
  const destroyed = (tab: { pdf(): PdfFile | null }, doc: FakeDocument) =>
    tab.pdf() === null && doc.destroy.mock.calls.length === 1;

  beforeEach(() => {
    window.matchMedia ??= (() => ({ matches: false, addEventListener: vi.fn() })) as never;
    fake = fakeBackend({ findWikiRoot: async () => "/v", watchFile: async () => undefined });
    fake.useFiles({ "/v/a.md": "# A" });
    pdfs = {
      tabSupported: true,
      load: vi.fn(async (path: string): Promise<PdfFile> => {
        if (!/\.pdf$/i.test(path)) throw new Error("This file is not a valid PDF: bad");
        return new PdfFile(path, fakeDocument() as never);
      }),
      openWithSystem: vi.fn(async (_path: string) => undefined),
      locate: vi.fn((path: string) =>
        path.startsWith("/v/") ? { root: "v", rel: path.slice(3) } : null,
      ),
    };
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      providers: [
        ...ACTIVE_TAB_PROVIDERS,
        { provide: PdfService, useValue: pdfs },
        { provide: PDF_OPENER, useExisting: PdfTabsService },
      ],
    });
    tabs = TestBed.inject(TabsService);
    pdfTabs = TestBed.inject(PdfTabsService);
  });

  const documentOf = (tab: { pdf(): PdfFile | null }) =>
    tab.pdf()!.document as unknown as FakeDocument;

  it("opens a tab with the view pdf; the title is the file name", async () => {
    const tab = (await pdfTabs.open("C:\\v\\Papers\\doc.pdf"))!;

    expect(tab.view()).toBe("pdf");
    expect(tab.pdf()?.path).toBe("C:/v/Papers/doc.pdf");
    expect(tab.pdf()?.title).toBe("doc.pdf");
    expect(tabs.activeTab()).toBe(tab);
    expect(tabs.showWorkspace()).toBe(true);
  });

  it("loads the document before the tab is created", async () => {
    let release!: () => void;
    pdfs.load.mockImplementationOnce(
      (path: string) =>
        new Promise<PdfFile>((resolve) => {
          release = () => resolve(new PdfFile(path, fakeDocument() as never));
        }),
    );
    const opening = pdfTabs.open("/v/doc.pdf");
    await Promise.resolve();
    expect(tabs.panes()[0].tabs.length).toBe(1);

    release();
    await opening;
    expect(tabs.panes()[0].tabs.length).toBe(2);
  });

  it("opens no tab for a PDF that cannot be read and gives the error", async () => {
    await expect(pdfTabs.open("/v/broken.txt")).rejects.toThrow("not a valid PDF");

    expect(tabs.panes()[0].tabs.length).toBe(1);
    expect(tabs.activeTab().view()).toBeNull();
  });

  it("focuses the tab that shows the PDF already", async () => {
    const first = (await pdfTabs.open("/v/doc.pdf"))!;
    await tabs.openInNewTab("/v/a.md");

    const again = await pdfTabs.open("/v/doc.pdf");

    expect(again).toBe(first);
    expect(tabs.activeTab()).toBe(first);
    expect(tabs.panes()[0].tabs.length).toBe(3);
    expect(pdfs.load).toHaveBeenCalledTimes(1);
  });

  it("opens one tab when the same PDF is opened twice before the first load ends", async () => {
    const [a, b] = await Promise.all([pdfTabs.open("/v/doc.pdf"), pdfTabs.open("/v/doc.pdf")]);

    expect(a).toBe(b);
    expect(pdfs.load).toHaveBeenCalledTimes(1);
    expect(tabs.panes()[0].tabs.filter((t) => t.view() === "pdf").length).toBe(1);
  });

  it.each([
    ["openPreview", true],
    ["openPreview", false],
    ["openInNewTab", true],
    ["openPinned", true],
    ["openPinned", false],
  ] as const)("%s opens a PDF in the PDF tab (previews: %s)", async (method, previews) => {
    TestBed.inject(SettingsService).previewTabs.set(previews);

    await tabs[method]("C:\\v\\Doc.PDF", { line: 3 });
    await tabs[method]("C:/v/Doc.PDF");

    expect(tabs.activeTab().view()).toBe("pdf");
    expect(tabs.activeTab().pdf()?.path).toBe("C:/v/Doc.PDF");
    expect(tabs.activeTab().doc.path()).toBeNull();
    expect(tabs.panes()[0].tabs.length).toBe(2);
    expect(pdfs.load).toHaveBeenCalledTimes(1);
  });

  it("openPreview hands a PDF to the system app on a mobile system, without a tab", async () => {
    pdfs.tabSupported = false;

    await tabs.openPreview("/v/doc.pdf");

    expect(pdfs.openWithSystem).toHaveBeenCalledWith("/v/doc.pdf");
    expect(tabs.panes()[0].tabs.length).toBe(1);
  });

  it("destroys the document once when the tab closes", async () => {
    const tab = (await pdfTabs.open("/v/doc.pdf"))!;
    const doc = documentOf(tab);

    tabs.closeTab(tabs.panes()[0].id, tab.id);
    TestBed.tick();
    TestBed.tick();

    expect(destroyed(tab, doc)).toBe(true);
  });

  it("destroys the document when the tab goes with close others, close all or a reset", async () => {
    const a = (await pdfTabs.open("/v/a.pdf"))!;
    const docA = documentOf(a);
    const b = (await pdfTabs.open("/v/b.pdf"))!;
    const docB = documentOf(b);
    await tabs.openInNewTab("/v/a.md");

    tabs.closeOthers();
    TestBed.tick();
    expect(destroyed(a, docA)).toBe(true);
    expect(destroyed(b, docB)).toBe(true);

    const c = (await pdfTabs.open("/v/c.pdf"))!;
    const docC = documentOf(c);
    tabs.reset();
    TestBed.tick();
    expect(destroyed(c, docC)).toBe(true);
  });

  it("destroys the document when a note opens in the tab", async () => {
    const tab = (await pdfTabs.open("/v/doc.pdf"))!;
    const doc = documentOf(tab);

    tab.view.set(null);
    TestBed.tick();

    expect(destroyed(tab, doc)).toBe(true);
    expect(tabs.panes()[0].tabs).toContain(tab);
  });

  it("keeps the document while the tab is only hidden", async () => {
    const tab = (await pdfTabs.open("/v/doc.pdf"))!;
    await tabs.openInNewTab("/v/a.md");
    TestBed.tick();

    expect(tab.pdf()).not.toBeNull();
    expect(documentOf(tab).destroy).not.toHaveBeenCalled();
  });

  it("destroys a loaded document that finds no room for a tab", async () => {
    for (let i = tabs.panes()[0].tabs.length; i < MAX_TABS; i++) tabs.newTab();
    const doc = fakeDocument();
    pdfs.load.mockResolvedValueOnce(new PdfFile("/v/doc.pdf", doc as never));

    await expect(pdfTabs.open("/v/doc.pdf")).rejects.toThrow(/At most/);

    expect(doc.destroy).toHaveBeenCalledTimes(1);
  });

  it("hands the file to the system opener where there is no PDF tab", async () => {
    pdfs.tabSupported = false;

    expect(await pdfTabs.open("/v/doc.pdf")).toBeNull();

    expect(pdfs.openWithSystem).toHaveBeenCalledWith("/v/doc.pdf");
    expect(pdfs.load).not.toHaveBeenCalled();
    expect(tabs.panes()[0].tabs.length).toBe(1);
  });

  describe("at a highlight (#829)", () => {
    const id = "20261202T101500Z-0a1b2c";
    const stored = () => ({
      id,
      kind: "pdf",
      root: "v",
      path: "Papers/doc.pdf",
      page: 2,
      prefix: "",
      suffix: "",
      quote: "passage",
      comment: "",
    });

    it("hands the highlight to a new tab", async () => {
      answer(stored());
      const tab = (await pdfTabs.open("/v/Papers/doc.pdf", { highlight: id }))!;
      expect(backend.getHighlight).toHaveBeenCalledWith(id);
      expect(tab.pdf()?.target).toMatchObject({ id, page: 2 });
      expect(notice()).toBeUndefined();
    });

    it("focuses the open PDF and goes to the passage", async () => {
      answer(stored());
      const first = (await pdfTabs.open("/v/Papers/doc.pdf"))!;
      await tabs.openInNewTab("/v/a.md");
      const showTarget = vi.fn();
      first.pdf()!.viewer.set({ showTarget } as never);
      const again = await pdfTabs.open("/v/Papers/doc.pdf", { highlight: id });
      expect(again).toBe(first);
      expect(tabs.activeTab()).toBe(first);
      expect(first.pdf()!.target).toMatchObject({ id });
      expect(showTarget).toHaveBeenCalled();
    });

    it("opens the PDF without a target and says why when the highlight is gone", async () => {
      answer(null);
      const tab = (await pdfTabs.open("/v/Papers/doc.pdf", { highlight: id }))!;
      expect(tab.view()).toBe("pdf");
      expect(tab.pdf()!.target).toBeNull();
      expect(notice()).toBe("The highlight no longer exists");
    });
  });
});
