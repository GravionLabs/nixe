// @vitest-environment jsdom
import "@angular/compiler";
import { TestBed } from "@angular/core/testing";
import { BrowserTestingModule, platformBrowserTesting } from "@angular/platform-browser/testing";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@tauri-apps/plugin-dialog", () => ({ open: vi.fn() }));

import { fakeBackend } from "../../../testing/fake-backend";
import type { FakeBackend } from "../../../testing/fake-backend";
import { backend } from "../file/backend";
import type { Highlight } from "../file/backend";
import { HighlightsService } from "../highlights/highlights.service";
import { MobileDrawerService } from "../shell/mobile-drawer.service";
import { MAX_TABS } from "../tabs/layout";
import { ACTIVE_TAB_PROVIDERS, TabsService } from "../tabs/tabs.service";
import type { EpubBook } from "./epub";
import { EpubTabsService } from "./epub-tabs.service";
import { EpubService } from "./epub.service";

const BOOK = "/v/Books/sample.epub";
const ID = "20261202T101500Z-0a1b2c";
const CFI = "epubcfi(/6/4!/4/2,/1:0,/1:5)";
const HIGHLIGHT = { id: ID, kind: "epub", root: "v", path: "Books/sample.epub", cfi: CFI };

describe("EpubTabsService", () => {
  let books: EpubTabsService;
  let tabs: TabsService;
  let fake: FakeBackend;
  const reader = {
    load: vi.fn<(path: string) => Promise<EpubBook>>(),
    locate: (path: string) => (path.startsWith("/v/") ? { root: "v", rel: path.slice(3) } : null),
  };

  beforeAll(() => {
    TestBed.initTestEnvironment(BrowserTestingModule, platformBrowserTesting());
  });

  beforeEach(() => {
    window.matchMedia ??= (() => ({ matches: false, addEventListener: vi.fn() })) as never;
    fake = fakeBackend({ findWikiRoot: async () => "/v", watchFile: async () => undefined });
    fake.useFiles({ "/v/a.md": "# A" });
    reader.load.mockReset().mockImplementation(async (path) => {
      if (!path.endsWith(".epub")) throw new Error("not a book");
      return { path, title: "Sample" } as EpubBook;
    });
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      providers: [...ACTIVE_TAB_PROVIDERS, { provide: EpubService, useValue: reader }],
    });
    books = TestBed.inject(EpubTabsService);
    tabs = TestBed.inject(TabsService);
  });

  afterEach(() => fake.verify());

  const stored = (highlight: object | null) =>
    fake.answer({ getHighlight: async () => highlight as Highlight | null });
  const notice = () => TestBed.inject(HighlightsService).notice()?.text;

  it("opens a tab with the view epub and the book, and closes the drawer of the phone", async () => {
    const drawer = TestBed.inject(MobileDrawerService);
    drawer.open();

    const tab = await books.open("C:\\v\\sample.epub");

    expect(tab.view()).toBe("epub");
    expect(tab.epub()).toEqual({ path: "C:/v/sample.epub", title: "Sample" });
    expect(tabs.activeTab()).toBe(tab);
    expect(drawer.visible()).toBe(false);
  });

  it("downloads the book of an https link and opens the local file once", async () => {
    fake.answer({ downloadEpub: async () => "/data/books/sample-1.epub" });
    const url = "https://example.org/books/sample.epub";

    const tab = await books.open(url);

    expect(backend.downloadEpub).toHaveBeenCalledWith(url);
    expect(tab.epub()?.path).toBe("/data/books/sample-1.epub");
    expect(await books.open(url)).toBe(tab);
    expect(tabs.allTabs()).toHaveLength(2);
  });

  it("opens no tab when the download is refused", async () => {
    fake.answer({ downloadEpub: () => Promise.reject("book too large (limit 50 MB)") });

    await expect(books.open("https://example.org/big.epub")).rejects.toMatch("too large");

    expect(tabs.allTabs()).toHaveLength(1);
  });

  it("opens no tab for a book that cannot be read", async () => {
    await expect(books.open("/v/broken.txt")).rejects.toThrow("not a book");

    expect(tabs.allTabs()).toHaveLength(1);
    expect(tabs.activeTab().view()).toBeNull();
  });

  it("fails at the tab limit and opens no tab", async () => {
    while (tabs.allTabs().length < MAX_TABS) tabs.newTab();

    await expect(books.open(BOOK)).rejects.toThrow(/At most/);

    expect(tabs.allTabs().some((t) => t.view() === "epub")).toBe(false);
  });

  it("focuses the tab that reads the book already", async () => {
    const first = await books.open(BOOK);
    await tabs.openInNewTab("/v/a.md");

    expect(await books.open(BOOK)).toBe(first);

    expect(tabs.activeTab()).toBe(first);
    expect(tabs.allTabs()).toHaveLength(3);
  });

  it("opens one tab when the same book is opened twice before the first read ends", async () => {
    const [a, b] = await Promise.all([books.open(BOOK), books.open(BOOK)]);

    expect(a).toBe(b);
    expect(tabs.allTabs().filter((t) => t.view() === "epub")).toEqual([a]);
  });

  describe("at a highlight (#825)", () => {
    it("hands the anchor of the highlight to a new tab", async () => {
      stored(HIGHLIGHT);

      const tab = await books.open(BOOK, { highlight: ID });

      expect(backend.getHighlight).toHaveBeenCalledWith(ID);
      expect(tab.epubTarget).toBe(CFI);
      expect(notice()).toBeUndefined();
    });

    it("focuses the open book and jumps to the passage", async () => {
      stored(HIGHLIGHT);
      const first = await books.open(BOOK);
      await tabs.openInNewTab("/v/a.md");
      const showTarget = vi.fn(async () => undefined);
      first.epubReader = { showTarget } as never;

      expect(await books.open(BOOK, { highlight: ID })).toBe(first);

      expect(tabs.activeTab()).toBe(first);
      expect(first.epubTarget).toBe(CFI);
      expect(showTarget).toHaveBeenCalled();
    });

    it("opens the book without a target and says why when the highlight is not of this book", async () => {
      stored({ ...HIGHLIGHT, path: "Books/other.epub" });

      const tab = await books.open(BOOK, { highlight: ID });

      expect(tab.view()).toBe("epub");
      expect(tab.epubTarget).toBeNull();
      expect(notice()).toBe("The highlight belongs to another source");
    });
  });
});
