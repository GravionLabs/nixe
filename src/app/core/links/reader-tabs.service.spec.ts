// @vitest-environment jsdom
import "@angular/compiler";
import { TestBed } from "@angular/core/testing";
import { BrowserTestingModule, platformBrowserTesting } from "@angular/platform-browser/testing";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@tauri-apps/plugin-dialog", () => ({ open: vi.fn() }));

import { EpubTabsService } from "../epub/epub-tabs.service";
import { PdfTabsService } from "../pdf/pdf-tabs.service";
import { ReaderTabsService } from "./reader-tabs.service";

describe("ReaderTabsService", () => {
  const books = { open: vi.fn() };
  const pdfs = { open: vi.fn() };

  beforeAll(() => {
    TestBed.initTestEnvironment(BrowserTestingModule, platformBrowserTesting());
  });

  beforeEach(() => {
    books.open.mockReset().mockResolvedValue({});
    pdfs.open.mockReset().mockResolvedValue(null);
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      providers: [
        { provide: EpubTabsService, useValue: books },
        { provide: PdfTabsService, useValue: pdfs },
      ],
    });
  });

  const open = (path: string, highlight?: string | null) =>
    TestBed.inject(ReaderTabsService).open(path, highlight);

  it("opens a PDF in the PDF tab, at the highlight when there is one", async () => {
    await open("/v/Doc.PDF");
    await open("/v/Doc.PDF", "id");

    expect(pdfs.open.mock.calls).toEqual([["/v/Doc.PDF"], ["/v/Doc.PDF", { highlight: "id" }]]);
    expect(books.open).not.toHaveBeenCalled();
  });

  it("opens a book in the reader, also one on the web whose URL ends in .pdf", async () => {
    await open("/v/Book.epub", "id");
    await open("https://example.org/Book.epub?from=x.pdf");

    expect(books.open.mock.calls).toEqual([
      ["/v/Book.epub", { highlight: "id" }],
      ["https://example.org/Book.epub?from=x.pdf"],
    ]);
    expect(pdfs.open).not.toHaveBeenCalled();
  });

  it("gives the error of the reader to the caller", async () => {
    books.open.mockRejectedValue(new Error("gone"));

    await expect(open("/v/Book.epub")).rejects.toThrow("gone");
  });
});
