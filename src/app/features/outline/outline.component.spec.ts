// @vitest-environment jsdom
import "@angular/compiler";
import { signal } from "@angular/core";
import { TestBed } from "@angular/core/testing";
import { BrowserTestingModule, platformBrowserTesting } from "@angular/platform-browser/testing";
import type { PDFDocumentProxy } from "pdfjs-dist/legacy/build/pdf.mjs";
import { beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn() }));
const opener = new OpenerFake();

import { BookmarksService } from "../../core/bookmarks/bookmarks.service";
import { EditorService } from "../../core/editor/editor.service";
import { DocumentService } from "../../core/file/document.service";
import { OutlineService } from "../../core/outline/outline.service";
import type { PdfFile } from "../../core/pdf/pdf-file";
import { OutlineComponent } from "./outline.component";
import { pressArrow } from "../../../testing/list-keys";
import { OpenerService } from "../../core/dialog/opener.service";
import { OpenerFake } from "../../../testing/dialog-fake";

function render(text: string, editing = false) {
  const content = signal(text);
  const pendingLine = signal<number | null>(null);
  const scrollToLine = vi.fn();
  const bookmarks = {
    relative: (p: string | null) => (p ? p.slice(3) : null),
    bookmarkHeading: vi.fn(),
  };
  TestBed.resetTestingModule();
  TestBed.configureTestingModule({
    providers: [
      { provide: OpenerService, useValue: opener },
      {
        provide: DocumentService,
        useValue: {
          content,
          pendingLine,
          path: signal("/v/n.md"),
          jump: (_t: unknown, scroll: () => boolean) => scroll(),
        },
      },
      { provide: BookmarksService, useValue: bookmarks },
      { provide: EditorService, useValue: { editing: signal(editing), handle: { scrollToLine } } },
    ],
  });
  TestBed.overrideComponent(OutlineComponent, { set: { styleUrls: [], styles: [] } });
  const fixture = TestBed.createComponent(OutlineComponent);
  fixture.detectChanges();
  const outline = TestBed.inject(OutlineService);
  return {
    fixture,
    el: fixture.nativeElement as HTMLElement,
    outline,
    pendingLine,
    scrollToLine,
    bookmarks,
  };
}

describe("OutlineComponent", () => {
  beforeAll(() => {
    TestBed.initTestEnvironment(BrowserTestingModule, platformBrowserTesting());
  });

  it("lists the headings as a tree with their levels", () => {
    const { el } = render("# A\n## B\n# C");
    const items = Array.from(el.querySelectorAll("li")).map((li) =>
      li.querySelector("button.heading")!.textContent!.trim(),
    );
    expect(items).toEqual(["A", "B", "C"]);
    expect(
      Array.from(el.querySelectorAll("li")).map((li) => li.getAttribute("aria-level")),
    ).toEqual(["1", "2", "1"]);
  });

  it("says so when there are no headings", () => {
    const { el } = render("text");
    expect(el.textContent).toContain("No headings");
    expect(el.querySelectorAll("button.heading").length).toBe(0);
  });

  it("scrolls the viewer to the heading on click", () => {
    const { el, pendingLine, scrollToLine } = render("# A\ntext\n## B");
    el.querySelectorAll("button.heading")[1]!.click();
    expect(pendingLine()).toBe(3);
    expect(scrollToLine).not.toHaveBeenCalled();
  });

  it("says that a tapped heading was jumped to", () => {
    const { el, fixture, pendingLine } = render("# A\ntext\n## B");
    const lines: (number | null)[] = [];
    fixture.componentInstance.jumped.subscribe(() => lines.push(pendingLine()));
    el.querySelectorAll<HTMLElement>("button.heading")[1]!.click();
    expect(lines).toEqual([3]);
  });

  it("bookmarks a heading from its context menu", () => {
    const { el, bookmarks } = render("# A\ntext\n## B");
    const event = new MouseEvent("contextmenu", { bubbles: true, cancelable: true });
    el.querySelectorAll("button.heading")[1]!.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(true);
    expect(bookmarks.bookmarkHeading).toHaveBeenCalledWith("n.md", "B");
  });

  it("scrolls the editor to the heading on click while editing", () => {
    const { el, pendingLine, scrollToLine } = render("# A\ntext\n## B", true);
    el.querySelectorAll("button.heading")[1]!.click();
    expect(scrollToLine).toHaveBeenCalledWith(3);
    expect(pendingLine()).toBeNull();
  });

  it("highlights the current heading and updates while the text changes", () => {
    const { fixture, el, outline } = render("# A\ntext\n# B");
    outline.topLine.set(3);
    fixture.detectChanges();
    expect(el.querySelector("button.hx-list-row-current")!.textContent!.trim()).toBe("B");
    outline.editorText.set("# A\ntext\n# B\n# Typed");
    fixture.detectChanges();
    expect(el.querySelectorAll("button.heading").length).toBe(3);
    outline.topLine.set(1);
    fixture.detectChanges();
    expect(el.querySelector("button.hx-list-row-current")!.textContent!.trim()).toBe("A");
    expect(el.querySelectorAll("button.hx-list-row-current").length).toBe(1);
  });

  it("announces the current heading as the location", () => {
    const { fixture, el, outline } = render("# A\ntext\n# B");
    outline.topLine.set(3);
    fixture.detectChanges();
    const rows = el.querySelectorAll("button[hx-list-row]");
    expect([...rows].map((r) => r.getAttribute("aria-current"))).toEqual([null, "location"]);
  });

  it("moves through the headings with the arrows, in document order after folding", () => {
    const { fixture, el, outline } = render("# A\n## B\n# C");
    outline.collapseTo(1);
    fixture.detectChanges();
    outline.expandAll();
    fixture.detectChanges();
    const rows = el.querySelectorAll<HTMLButtonElement>("button[hx-list-row]");
    rows[0].focus();
    pressArrow(rows[0], "ArrowDown");
    expect(document.activeElement).toBe(rows[1]);
    pressArrow(rows[1], "ArrowDown");
    expect(document.activeElement).toBe(rows[2]);
  });

  describe("folding", () => {
    const text = "# A\n## B\n### C\n# D";
    const labels = (el: HTMLElement) =>
      Array.from(el.querySelectorAll("button.heading")).map((b) => b.textContent!.trim());

    it("collapses to H1, H2 or H3 and expands all", () => {
      const { fixture, el } = render(text);
      const level = (name: string) =>
        (Array.from(el.querySelectorAll("button.level")) as HTMLButtonElement[])
          .find((b) => b.textContent!.trim() === name)!
          .click();
      level("H1");
      fixture.detectChanges();
      expect(labels(el)).toEqual(["A", "D"]);
      level("H2");
      fixture.detectChanges();
      expect(labels(el)).toEqual(["A", "B", "D"]);
      level("H3");
      fixture.detectChanges();
      expect(labels(el)).toEqual(["A", "B", "C", "D"]);
      level("H1");
      level("All");
      fixture.detectChanges();
      expect(labels(el)).toEqual(["A", "B", "C", "D"]);
    });

    it("folds a single heading with children", () => {
      const { fixture, el } = render(text);
      expect(el.querySelectorAll("button.fold").length).toBe(2);
      (el.querySelector("button.fold") as HTMLButtonElement).click();
      fixture.detectChanges();
      expect(labels(el)).toEqual(["A", "D"]);
      expect(el.querySelector("li")!.getAttribute("aria-expanded")).toBe("false");
    });

    it("marks the parent while the current heading is folded away", () => {
      const { fixture, el, outline } = render(text);
      outline.topLine.set(3);
      fixture.detectChanges();
      expect(el.querySelector("button.hx-list-row-current")!.textContent!.trim()).toBe("C");
      outline.collapseTo(1);
      fixture.detectChanges();
      expect(el.querySelector("button.hx-list-row-current")!.textContent!.trim()).toBe("A");
      expect(el.querySelectorAll("button.hx-list-row-current").length).toBe(1);
      outline.expandAll();
      fixture.detectChanges();
      expect(el.querySelector("button.hx-list-row-current")!.textContent!.trim()).toBe("C");
    });
  });
});

describe("OutlineComponent for a PDF", () => {
  const items = [
    {
      title: "Intro",
      dest: [{ num: 1, gen: 0 }],
      items: [{ title: "Scope", dest: [{ num: 3, gen: 0 }] }],
    },
    { title: "Site", url: "https://example.com/", dest: null },
    { title: "Script", url: "javascript:alert(1)", dest: null },
    { title: "File", url: "ftp://example.com/x", dest: null },
  ];

  async function renderPdf(outlineItems: unknown = items) {
    const goToDestination = vi.fn();
    const page = signal(1);
    const file = {
      path: "/v/a.pdf",
      page,
      destroyed: signal(false),
      viewer: signal({ goToDestination }),
      document: {
        getOutline: () => Promise.resolve(outlineItems),
        getDestination: () => Promise.resolve(null),
        getPageIndex: (ref: { num: number }) => Promise.resolve(ref.num - 1),
      } as unknown as PDFDocumentProxy,
    } as unknown as PdfFile;
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      providers: [
        { provide: OpenerService, useValue: opener },
        { provide: DocumentService, useValue: { content: signal(""), path: signal(null) } },
        { provide: BookmarksService, useValue: { relative: vi.fn(), bookmarkHeading: vi.fn() } },
        { provide: EditorService, useValue: { editing: signal(false) } },
      ],
    });
    TestBed.overrideComponent(OutlineComponent, { set: { styleUrls: [], styles: [] } });
    TestBed.inject(OutlineService).pdfSource = () => file;
    const fixture = TestBed.createComponent(OutlineComponent);
    fixture.detectChanges();
    await fixture.whenStable();
    await new Promise((r) => setTimeout(r, 0));
    fixture.detectChanges();
    return { fixture, el: fixture.nativeElement as HTMLElement, goToDestination, page };
  }

  const rows = (el: HTMLElement) => [...el.querySelectorAll<HTMLButtonElement>("button.heading")];

  it("lists the nested outline with fold buttons", async () => {
    const { fixture, el } = await renderPdf();
    expect(rows(el).map((b) => b.textContent!.trim())).toEqual([
      "Intro",
      "Scope",
      "Site",
      "Script",
      "File",
    ]);
    el.querySelector<HTMLButtonElement>("button.fold")!.click();
    fixture.detectChanges();
    expect(rows(el).map((b) => b.textContent!.trim())).toEqual(["Intro", "Site", "Script", "File"]);
  });

  it("goes to the destination on a click", async () => {
    const { el, goToDestination } = await renderPdf();
    rows(el)[1]!.click();
    expect(goToDestination).toHaveBeenCalledWith([{ num: 3, gen: 0 }]);
  });

  it("marks the entry of the current page and follows scrolling", async () => {
    const { fixture, el, page } = await renderPdf();
    const marked = () => el.querySelector("button.hx-list-row-current")!.textContent!.trim();
    expect(marked()).toBe("Intro");
    page.set(3);
    fixture.detectChanges();
    expect(marked()).toBe("Scope");
    expect(el.querySelectorAll("button.hx-list-row-current").length).toBe(1);
  });

  it("opens an http entry with the system opener and no other scheme", async () => {
    opener.urls.length = 0;
    const { el, goToDestination } = await renderPdf();
    rows(el)[2]!.click();
    expect(opener.urls).toContain("https://example.com/");
    rows(el)[3]!.click();
    rows(el)[4]!.click();
    expect(opener.urls).toHaveLength(1);
    expect(goToDestination).not.toHaveBeenCalled();
  });

  it("shows the empty state for a PDF without an outline", async () => {
    const { el } = await renderPdf(null);
    expect(el.textContent).toContain("No outline");
    expect(rows(el).length).toBe(0);
  });

  it("does not bookmark an entry and keeps the browser menu", async () => {
    const { el } = await renderPdf();
    const event = new MouseEvent("contextmenu", { bubbles: true, cancelable: true });
    rows(el)[0]!.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(false);
    expect(rows(el)[0]!.hasAttribute("title")).toBe(false);
  });
});
