// @vitest-environment jsdom
import "@angular/compiler";
import { signal } from "@angular/core";
import { TestBed } from "@angular/core/testing";
import { BrowserTestingModule, platformBrowserTesting } from "@angular/platform-browser/testing";
import { beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn() }));
vi.mock("@tauri-apps/plugin-dialog", () => ({ open: vi.fn() }));

import type { PDFDocumentProxy } from "pdfjs-dist/legacy/build/pdf.mjs";
import type { PdfFile } from "../pdf/pdf-file";
import { DocumentService } from "../file/document.service";
import { OutlineService } from "./outline.service";

function setup(text: string) {
  const content = signal(text);
  TestBed.resetTestingModule();
  TestBed.configureTestingModule({
    providers: [{ provide: DocumentService, useValue: { content } }],
  });
  return { outline: TestBed.inject(OutlineService), content };
}

describe("OutlineService", () => {
  beforeAll(() => {
    TestBed.initTestEnvironment(BrowserTestingModule, platformBrowserTesting());
  });

  it("follows the saved note, and the editor text while typing", () => {
    const { outline, content } = setup("# A");
    expect(outline.headings().map((h) => h.text)).toEqual(["A"]);
    outline.editorText.set("# A\n## Typed");
    expect(outline.headings().map((h) => h.text)).toEqual(["A", "Typed"]);
    outline.editorText.set(null);
    content.set("# Other");
    expect(outline.headings().map((h) => h.text)).toEqual(["Other"]);
  });

  it("highlights the heading at the top line while scrolling", () => {
    const { outline } = setup("# A\ntext\n# B\ntext");
    outline.topLine.set(2);
    expect(outline.current()).toBe(0);
    outline.topLine.set(4);
    expect(outline.current()).toBe(1);
  });

  describe("a PDF", () => {
    const outline = [
      {
        title: "One",
        dest: [{ num: 1, gen: 0 }],
        items: [{ title: "Sub", dest: [{ num: 3, gen: 0 }] }],
      },
      { title: "Two", dest: [{ num: 5, gen: 0 }] },
    ];
    function pdfSetup(items: unknown = outline, path: string | null = "/v/a.pdf") {
      const { outline: service, content } = setup("# Note");
      const page = signal(1);
      const destroyed = signal(false);
      const file = {
        path: "/v/a.pdf",
        page,
        destroyed,
        document: {
          getOutline: () => Promise.resolve(items),
          getDestination: () => Promise.resolve(null),
          getPageIndex: (ref: { num: number }) => Promise.resolve(ref.num - 1),
        } as unknown as PDFDocumentProxy,
      } as unknown as PdfFile;
      const source = signal<PdfFile | null>(path ? file : null);
      service.pdfSource = source;
      return { service, content, page, destroyed, source, file };
    }
    const settle = async () => {
      TestBed.tick();
      await new Promise((r) => setTimeout(r, 0));
      TestBed.tick();
    };

    it("lists the outline of the document instead of the headings of a note", async () => {
      const { service } = pdfSetup();
      await settle();
      expect(service.pdf()).not.toBeNull();
      expect(service.entries().map((e) => e.text)).toEqual(["One", "Sub", "Two"]);
      expect(service.tree().map((n) => [n.text, n.children.length])).toEqual([
        ["One", 1],
        ["Two", 0],
      ]);
      expect(service.headings().map((h) => h.text)).toEqual(["Note"]);
    });

    it("marks the entry of the current page and follows the page", async () => {
      const { service, page } = pdfSetup();
      await settle();
      expect(service.current()).toBe(0);
      page.set(4);
      expect(service.current()).toBe(1);
      page.set(7);
      expect(service.current()).toBe(2);
      service.toggle(0);
      expect(service.marked()).toBe(2);
      page.set(4);
      expect(service.marked()).toBe(0);
    });

    it("is empty for a PDF without an outline", async () => {
      const { service } = pdfSetup(null);
      await settle();
      expect(service.entries()).toEqual([]);
      expect(service.tree()).toEqual([]);
    });

    it("reads the outline again for another document and drops it with the PDF", async () => {
      const { service, source, destroyed } = pdfSetup();
      await settle();
      destroyed.set(true);
      expect(service.pdf()).toBeNull();
      expect(service.entries().map((e) => e.text)).toEqual(["Note"]);
      source.set(null);
      expect(service.pdf()).toBeNull();
    });

    it("keeps its folds while the tab shows the PDF", async () => {
      const { service } = pdfSetup();
      await settle();
      service.toggle(0);
      expect([...service.folded()]).toEqual([0]);
      service.expandAll();
      expect([...service.folded()]).toEqual([]);
      service.collapseTo(1);
      expect([...service.folded()]).toEqual([0]);
    });
  });
});
