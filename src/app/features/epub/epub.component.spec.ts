// @vitest-environment jsdom
import "@angular/compiler";
import { readFileSync } from "node:fs";
import { signal } from "@angular/core";
import type { ComponentFixture } from "@angular/core/testing";
import { TestBed } from "@angular/core/testing";
import { By } from "@angular/platform-browser";
import { BrowserTestingModule, platformBrowserTesting } from "@angular/platform-browser/testing";
import type { HxMenuItem } from "@gravionlabs/helix-ui";
import { HxMenu, HxTooltip } from "@gravionlabs/helix-ui";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const view = vi.hoisted(() => ({
  open: vi.fn(),
  init: vi.fn(),
  goTo: vi.fn(),
  next: vi.fn(),
  prev: vi.fn(),
  close: vi.fn(),
  setAttribute: vi.fn(),
  setStyles: vi.fn(),
  getContents: vi.fn(),
  getCFI: vi.fn(),
  resolveCFI: vi.fn(),
  addAnnotation: vi.fn(),
  deleteAnnotation: vi.fn(),
}));
/** True while the mocked view shows a fixed-layout book. */
const layout = vi.hoisted(() => ({ fixed: false }));

// The real view renders in a browser (`e2e/epub.e2e.ts`); jsdom has no layout and loads no frames.
vi.mock("foliate-js/view.js", async () => {
  customElements.define(
    "foliate-view",
    class extends HTMLElement {
      renderer = {
        setAttribute: view.setAttribute,
        setStyles: view.setStyles,
        getContents: view.getContents,
      };
      get isFixedLayout() {
        return layout.fixed;
      }
      getCFI = view.getCFI;
      resolveCFI = view.resolveCFI;
      addAnnotation = view.addAnnotation;
      deleteAnnotation = view.deleteAnnotation;
      open = view.open;
      init = view.init;
      goTo = view.goTo;
      next = view.next;
      prev = view.prev;
      close = view.close;
    },
  );
  // The module registers its own element: that one is not wanted here, the book parser is.
  const define = customElements.define.bind(customElements);
  customElements.define = (name, ...rest) => {
    if (name !== "foliate-view") define(name, ...rest);
  };
  try {
    return await vi.importActual<ViewModule>("foliate-js/view.js");
  } finally {
    customElements.define = define;
  }
});
vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn() }));
vi.mock("@tauri-apps/plugin-dialog", () => ({ open: vi.fn() }));

import type * as ViewModule from "foliate-js/view.js";
import type { EpubBook, EpubFlow } from "../../core/epub/epub";
import { bookCss } from "../../core/epub/epub";
import { EpubService } from "../../core/epub/epub.service";
import type { Highlight } from "../../core/file/backend";
import { CommandRegistry } from "../../core/commands/command-registry";
import { HighlightsNoteService } from "../../core/highlights/highlights-note.service";
import { HighlightsService } from "../../core/highlights/highlights.service";
import type { RootedPath } from "../../core/workspace/reading-root";
import { SettingsService } from "../../core/settings/settings.service";
import { CURRENT_TAB, TabsService } from "../../core/tabs/tabs.service";
import type { Tab } from "../../core/tabs/tabs.service";
import { EpubComponent, HIGHLIGHT_MESSAGES } from "./epub.component";

async function sample(): Promise<EpubBook> {
  const { makeBook } = await import("foliate-js/view.js");
  const file = new File([readFileSync("fixtures/books/sample.epub")], "sample.epub");
  return { path: "/v/sample.epub", title: "Nixe Sample Book", book: await makeBook(file) };
}

/** The CSS of a book in a document without theme tokens. */
function plainCss(dark: boolean, zoom: number): string {
  return bookCss({ background: "", text: "", link: "", selection: "" }, dark, zoom);
}

/** A `<style>` of the head, as a theme, the snippets or the settings are applied. */
function appStyle(css: string): HTMLStyleElement {
  const el = document.createElement("style");
  el.dataset["test"] = "";
  el.textContent = css;
  document.head.append(el);
  return el;
}

function lastCss(): string {
  return view.setStyles.mock.lastCall?.[0] as string;
}

async function settle(fixture: ComponentFixture<EpubComponent>): Promise<void> {
  for (let i = 0; i < 5; i++) {
    fixture.detectChanges();
    await fixture.whenStable();
    await new Promise((resolve) => setTimeout(resolve));
  }
}

describe("EpubComponent", () => {
  const position = vi.fn();
  const savePosition = vi.fn();
  const flushPosition = vi.fn();
  const locate = vi.fn<(path: string) => RootedPath | null>();
  const store = {
    list: vi.fn<HighlightsService["list"]>(),
    add: vi.fn<HighlightsService["add"]>(),
    setComment: vi.fn<HighlightsService["setComment"]>(),
    remove: vi.fn<HighlightsService["remove"]>(),
    askComment: vi.fn<HighlightsService["askComment"]>(),
    inform: vi.fn<HighlightsService["inform"]>(),
  };
  const highlightsNote = { createNote: vi.fn<HighlightsNoteService["createNote"]>() };
  const modeButton = (el: HTMLElement, name: "Paged" | "Scrolled") =>
    el.querySelector<HTMLButtonElement>(`.head hx-select-button button[aria-label=${name}]`)!;
  const flow = signal<EpubFlow>("paginated");
  const dark = signal(false);
  const zoom = signal(100);
  const epubTocWidth = signal(220);
  const epubTocVisible = signal(true);
  const setFlow = vi.fn((value: EpubFlow) => flow.set(value));
  /** The width of the stage; jsdom has no layout. */
  let width = 0;
  /** Reports a new size of the stage, as the `ResizeObserver` of the component gets it. */
  let resized: () => void = () => undefined;
  const disconnected = vi.fn();

  /** The entries that were brought into view, with the options; jsdom does not scroll. */
  const scrolled: unknown[] = [];

  const activeTab = signal<Tab | null>(null);
  const otherTab = {} as Tab;

  beforeAll(() => {
    TestBed.initTestEnvironment(BrowserTestingModule, platformBrowserTesting());
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    for (const el of document.head.querySelectorAll("style[data-test]")) el.remove();
    document.documentElement.removeAttribute("style");
    document.documentElement.classList.remove("app-dark");
  });

  beforeEach(() => {
    for (const fn of Object.values(view)) fn.mockReset().mockResolvedValue(undefined);
    view.setAttribute.mockReset();
    width = 1000;
    disconnected.mockClear();
    vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockImplementation(() => width);
    vi.stubGlobal(
      "ResizeObserver",
      class {
        constructor(callback: () => void) {
          resized = callback;
        }
        observe = vi.fn();
        disconnect = disconnected;
      },
    );
    scrolled.length = 0;
    HTMLElement.prototype.scrollIntoView = function (this: HTMLElement, options) {
      scrolled.push([this.textContent?.trim(), options]);
    };
    dark.set(false);
    zoom.set(100);
    epubTocWidth.set(220);
    epubTocVisible.set(true);
    flow.set("paginated");
    setFlow.mockClear();
    position.mockReset().mockResolvedValue(null);
    savePosition.mockReset();
    flushPosition.mockReset();
    layout.fixed = false;
    view.getContents.mockReset().mockReturnValue([]);
    view.getCFI.mockReset();
    view.resolveCFI.mockReset();
    locate.mockReset().mockReturnValue({ root: "Books", rel: "sample.epub" });
    for (const fn of Object.values(store)) fn.mockReset();
    highlightsNote.createNote.mockReset().mockResolvedValue(null);
    store.list.mockResolvedValue([]);
  });

  async function render(
    book: EpubBook | null,
    { active = true, target = null as string | null } = {},
  ) {
    const tab = { id: 3, epub: signal(book), epubTarget: target } as unknown as Tab;
    activeTab.set(active ? tab : otherTab);
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      providers: [
        { provide: CURRENT_TAB, useValue: tab },
        { provide: TabsService, useValue: { activeTab } },
        {
          provide: SettingsService,
          useValue: { dark, zoom, epubTocWidth, epubTocVisible },
        },
        {
          provide: EpubService,
          useValue: { flow, setFlow, position, savePosition, flushPosition, locate },
        },
        { provide: HighlightsService, useValue: store },
        { provide: HighlightsNoteService, useValue: highlightsNote },
      ],
    });
    TestBed.overrideComponent(EpubComponent, { set: { styleUrls: [] } });
    const fixture = TestBed.createComponent(EpubComponent);
    await settle(fixture);
    // The view is created after the module of foliate-js has loaded.
    await (book === null
      ? Promise.resolve()
      : vi.waitFor(() => {
          if (view.open.mock.calls.length === 0) throw new Error("the book is not opened yet");
        }));
    await settle(fixture);
    return { fixture, el: fixture.nativeElement as HTMLElement, tab };
  }

  it("opens the book in the view and shows the first text", async () => {
    const book = await sample();

    const { el } = await render(book);

    expect(el.querySelector("foliate-view")).not.toBeNull();
    expect(view.open).toHaveBeenCalledWith(book.book);
    expect(view.init).toHaveBeenCalledWith({ lastLocation: null, showTextStart: true });
    expect(view.setAttribute).toHaveBeenCalledWith("flow", "paginated");
    expect(el.querySelector("h1")?.textContent).toBe("Nixe Sample Book");
  });

  it("returns to the saved position", async () => {
    position.mockResolvedValue("epubcfi(/6/4!/4/2)");

    await render(await sample());

    expect(position).toHaveBeenCalledWith("/v/sample.epub");
    expect(view.init).toHaveBeenCalledWith({
      lastLocation: "epubcfi(/6/4!/4/2)",
      showTextStart: false,
    });
  });

  it("opens at the passage of a link over the saved position, and saves where it lands (#825)", async () => {
    position.mockResolvedValue("epubcfi(/6/2)");

    const { el, tab } = await render(await sample(), { target: "epubcfi(/6/8)" });

    expect(view.init).toHaveBeenCalledWith({ lastLocation: "epubcfi(/6/8)", showTextStart: false });
    expect(tab.epubTarget).toBeNull();
    el.querySelector("foliate-view")!.dispatchEvent(
      new CustomEvent("relocate", { detail: { cfi: "epubcfi(/6/8)" } }),
    );
    expect(savePosition).toHaveBeenCalledWith("/v/sample.epub", "epubcfi(/6/8)");
  });

  it("jumps to the passage of a link when the book is open already (#825)", async () => {
    const { tab } = await render(await sample());
    expect(view.goTo).not.toHaveBeenCalled();

    tab.epubTarget = "epubcfi(/6/8)";
    await tab.epubReader!.showTarget();

    expect(view.goTo).toHaveBeenCalledWith("epubcfi(/6/8)");
    expect(tab.epubTarget).toBeNull();
  });

  it("saves the position when the page changes, but not the one it restored", async () => {
    position.mockResolvedValue("epubcfi(/6/2)");
    const { el } = await render(await sample());
    const view = el.querySelector("foliate-view")!;

    view.dispatchEvent(new CustomEvent("relocate", { detail: { cfi: "epubcfi(/6/2)" } }));
    expect(savePosition).not.toHaveBeenCalled();
    view.dispatchEvent(new CustomEvent("relocate", { detail: { cfi: "epubcfi(/6/4)" } }));
    view.dispatchEvent(new CustomEvent("relocate", { detail: {} }));

    expect(savePosition).toHaveBeenCalledTimes(1);
    expect(savePosition).toHaveBeenCalledWith("/v/sample.epub", "epubcfi(/6/4)");
  });

  it("saves the restored page when the reader pages back to it", async () => {
    position.mockResolvedValue("epubcfi(/6/2)");
    const { el } = await render(await sample());
    const view = el.querySelector("foliate-view")!;

    for (const cfi of ["epubcfi(/6/2)", "epubcfi(/6/4)", "epubcfi(/6/2)"]) {
      view.dispatchEvent(new CustomEvent("relocate", { detail: { cfi } }));
    }

    expect(savePosition).toHaveBeenLastCalledWith("/v/sample.epub", "epubcfi(/6/2)");
  });

  it("styles the book with the theme and the zoom of the app", async () => {
    const { fixture } = await render(await sample());
    expect(view.setStyles).toHaveBeenLastCalledWith(plainCss(false, 100));

    dark.set(true);
    await settle(fixture);
    expect(view.setStyles).toHaveBeenLastCalledWith(plainCss(true, 100));

    zoom.set(150);
    await settle(fixture);
    expect(view.setStyles).toHaveBeenLastCalledWith(plainCss(true, 150));
  });

  it("opens the book with the colors of the theme tokens", async () => {
    appStyle(
      ":root { --h-content-background: #fffdf7; --h-text-color: #222222; --nixe-link-color: #aa0000; --nixe-selection-background: #ffee00; }",
    );

    await render(await sample());

    expect(lastCss()).toBe(
      bookCss(
        { background: "#fffdf7", text: "#222222", link: "#aa0000", selection: "#ffee00" },
        false,
        100,
      ),
    );
  });

  it("marks the elements with a background image of a chapter that loads", async () => {
    const { el } = await render(await sample());
    const frame = document.body.appendChild(document.createElement("iframe"));
    const doc = frame.contentDocument!;
    doc.body.innerHTML = '<div style="background-image: linear-gradient(red, blue)">a</div>';

    el.querySelector("foliate-view")!.dispatchEvent(new CustomEvent("load", { detail: { doc } }));

    expect(doc.querySelector("div")!.hasAttribute("data-nixe-keep-colors")).toBe(true);
    frame.remove();
  });

  it("restyles the open book when a theme or a snippet changes, and stays on the position", async () => {
    const { fixture, el } = await render(await sample());
    el.querySelector("foliate-view")!.dispatchEvent(
      new CustomEvent("relocate", { detail: { cfi: "epubcfi(/6/4)" } }),
    );
    view.goTo.mockClear();

    const theme = appStyle(":root { --h-content-background: #101418; }");
    await settle(fixture);
    expect(lastCss()).toContain("background: #101418");

    theme.textContent = ":root { --h-content-background: #202428; }";
    await settle(fixture);
    expect(lastCss()).toContain("background: #202428");

    theme.remove();
    await settle(fixture);
    expect(lastCss()).toBe(plainCss(false, 100));

    expect(view.goTo.mock.calls).toEqual(Array(3).fill(["epubcfi(/6/4)"]));
    expect(view.open).toHaveBeenCalledTimes(1);
  });

  it("gives an open book the new accent color", async () => {
    const accent = appStyle(":root { --nixe-link-color: #aa0000; }");
    const { fixture } = await render(await sample());

    accent.textContent = ":root { --nixe-link-color: #00aa00; }";
    await settle(fixture);

    expect(lastCss()).toContain("a:any-link:not(#_, svg *) { color: #00aa00 !important; }");
    expect(view.open).toHaveBeenCalledTimes(1);
  });

  it("reads the colors again when <html> changes", async () => {
    appStyle(":root.app-dark { --h-text-color: #eeeeee; }");
    const { fixture } = await render(await sample());

    document.documentElement.classList.add("app-dark");
    await settle(fixture);

    expect(lastCss()).toContain("color: #eeeeee");
  });

  it("leaves the book alone when the document changes but its colors do not", async () => {
    const { fixture } = await render(await sample());
    view.setStyles.mockClear();
    view.goTo.mockClear();

    appStyle(".other { color: red; }");
    await settle(fixture);

    expect(view.setStyles).not.toHaveBeenCalled();
    expect(view.goTo).not.toHaveBeenCalled();
  });

  it("stays on the position when the theme or the zoom changes", async () => {
    const { fixture, el } = await render(await sample());
    el.querySelector("foliate-view")!.dispatchEvent(
      new CustomEvent("relocate", { detail: { cfi: "epubcfi(/6/4)" } }),
    );
    view.goTo.mockClear();

    dark.set(true);
    await settle(fixture);
    zoom.set(120);
    await settle(fixture);

    expect(view.goTo).toHaveBeenCalledTimes(2);
    expect(view.goTo).toHaveBeenLastCalledWith("epubcfi(/6/4)");
  });

  it("writes the waiting position when the tab closes", async () => {
    const { fixture } = await render(await sample());

    fixture.destroy();

    expect(flushPosition).toHaveBeenCalledWith("/v/sample.epub");
  });

  it("lists the chapters and jumps to the one that is clicked", async () => {
    const { el } = await render(await sample());

    const entries = [...el.querySelectorAll<HTMLButtonElement>(".toc .entry")];
    expect(entries.map((e) => e.textContent?.trim())).toEqual(["Chapter 1", "Chapter 2"]);
    entries[1].click();

    expect(view.goTo).toHaveBeenCalledWith("OEBPS/chapter-2.xhtml");
  });

  it("marks the chapter of the position", async () => {
    const { fixture, el } = await render(await sample());

    el.querySelector("foliate-view")!.dispatchEvent(
      new CustomEvent("relocate", { detail: { tocItem: { href: "OEBPS/chapter-2.xhtml" } } }),
    );
    fixture.detectChanges();

    const entries = [...el.querySelectorAll<HTMLButtonElement>(".toc .entry")];
    expect(entries.map((e) => e.getAttribute("aria-current"))).toEqual([null, "location"]);
  });

  /** A book with parts: Part 1 holds two chapters, the second one a section. */
  async function nested(): Promise<EpubBook> {
    const book = await sample();
    book.book.toc = [
      {
        label: "Part 1",
        href: "p1",
        subitems: [
          { label: "Chapter 1", href: "p1" },
          { label: "Chapter 2", href: "c2", subitems: [{ label: "Section", href: "s" }] },
        ],
      },
      { label: "Part 2", href: "p2" },
    ];
    return book;
  }

  const nearest = { block: "nearest" };
  const labels = (el: HTMLElement) =>
    [...el.querySelectorAll(".toc .entry")].map((e) => e.textContent?.trim());
  const marked = (el: HTMLElement) =>
    [...el.querySelectorAll(".toc .entry[aria-current=location]")].map((e) =>
      e.textContent?.trim(),
    );
  const fold = (el: HTMLElement, name: string) =>
    el.querySelector<HTMLButtonElement>(`.toc .fold[aria-label="${name}"]`)!;

  it("gives every entry its full label as the tooltip and mutes the deeper levels", async () => {
    const { el } = await render(await nested());

    const entries = [...el.querySelectorAll<HTMLButtonElement>(".toc .entry")];
    expect(entries.map((e) => e.title)).toEqual(labels(el));
    expect(entries.every((e) => e.querySelector(".hx-list-row-label") !== null)).toBe(true);
    expect(entries.map((e) => e.classList.contains("deeper"))).toEqual([
      false,
      true,
      true,
      true,
      false,
    ]);
    expect(
      [...el.querySelectorAll(".toc [role=treeitem]")].map((li) => li.getAttribute("aria-level")),
    ).toEqual(["1", "2", "2", "3", "1"]);
  });

  it("folds and unfolds the entries with children", async () => {
    const { fixture, el } = await render(await nested());
    expect(el.querySelectorAll(".toc .fold")).toHaveLength(2);

    fold(el, "Collapse Part 1").click();
    fixture.detectChanges();
    expect(labels(el)).toEqual(["Part 1", "Part 2"]);
    expect(el.querySelector(".toc [role=treeitem]")!.getAttribute("aria-expanded")).toBe("false");
    expect(view.goTo).not.toHaveBeenCalled();

    fold(el, "Expand Part 1").click();
    fixture.detectChanges();
    expect(labels(el)).toEqual(["Part 1", "Chapter 1", "Chapter 2", "Section", "Part 2"]);
    expect(el.querySelector(".toc [role=treeitem]")!.getAttribute("aria-expanded")).toBe("true");
  });

  it("unfolds the chapter of a new position and brings it into view", async () => {
    const book = await nested();
    const { fixture, el } = await render(book);
    fold(el, "Collapse Chapter 2").click();
    fold(el, "Collapse Part 1").click();
    fixture.detectChanges();
    expect(scrolled).toEqual([]);

    relocate(el, { href: "s", label: "Section" });
    await settle(fixture);

    expect(marked(el)).toEqual(["Section"]);
    expect(scrolled).toEqual([["Section", nearest]]);

    relocate(el, { href: "p2", label: "Part 2" });
    await settle(fixture);
    expect(scrolled).toEqual([
      ["Section", nearest],
      ["Part 2", nearest],
    ]);
  });

  it("unfolds the entry of the position itself", async () => {
    const { fixture, el } = await render(await nested());
    fold(el, "Collapse Chapter 2").click();
    fixture.detectChanges();

    relocate(el, { href: "c2", label: "Chapter 2" });
    await settle(fixture);

    expect(labels(el)).toContain("Section");
  });

  it("keeps the folds of the reader on a page turn within the chapter", async () => {
    const { fixture, el } = await render(await nested());
    relocate(el, { href: "s", label: "Section" });
    await settle(fixture);

    fold(el, "Collapse Part 1").click();
    await settle(fixture);
    // The mark moves to the folded entry that hides the position.
    expect(marked(el)).toEqual(["Part 1"]);
    relocate(el, { href: "s", label: "Section" });
    await settle(fixture);

    expect(labels(el)).toEqual(["Part 1", "Part 2"]);
    expect(scrolled).toHaveLength(1);
  });

  it("marks the entry that foliate-js reports, also when another one has its href", async () => {
    const book = await nested();
    const { fixture, el } = await render(book);

    relocate(el, book.book.toc![0].subitems![0]);
    await settle(fixture);

    expect(marked(el)).toEqual(["Chapter 1"]);
  });

  it("starts the next book unfolded and without a mark", async () => {
    const book = await nested();
    const { fixture, el } = await render(book);
    relocate(el, { href: "p2", label: "Part 2" });
    fold(el, "Collapse Part 1").click();
    await settle(fixture);

    TestBed.inject(CURRENT_TAB).epub.set(await nested());
    await settle(fixture);

    expect(labels(el)).toHaveLength(5);
    expect(marked(el)).toEqual([]);
  });

  /** Reports a position, as the view does after a page turn. */
  const relocate = (el: HTMLElement, tocItem?: { href: string; label: string }) =>
    el
      .querySelector("foliate-view")!
      .dispatchEvent(new CustomEvent("relocate", { detail: { tocItem } }));

  it("shows the chapter of the position in the header and follows page turns", async () => {
    const { fixture, el } = await render(await sample());
    const chapter = () => el.querySelector(".head .chapter")?.textContent?.trim();
    expect(chapter()).toBeUndefined();

    relocate(el, { href: "OEBPS/chapter-1.xhtml", label: "Chapter 1" });
    fixture.detectChanges();
    expect(chapter()).toBe("Chapter 1");

    relocate(el, { href: "OEBPS/chapter-2.xhtml", label: "  Chapter 2\n" });
    fixture.detectChanges();
    expect(chapter()).toBe("Chapter 2");
  });

  it("shows no chapter for a position outside the table of contents or without a label", async () => {
    const { fixture, el } = await render(await sample());

    for (const tocItem of [undefined, { href: "OEBPS/chapter-2.xhtml", label: " " }]) {
      relocate(el, { href: "OEBPS/chapter-1.xhtml", label: "Chapter 1" });
      fixture.detectChanges();
      relocate(el, tocItem);
      fixture.detectChanges();

      expect(el.querySelector(".head .chapter")).toBeNull();
    }
  });

  it("offers the modes as icon buttons with a name", async () => {
    const { el } = await render(await sample());

    const group = el.querySelector(".head hx-select-button")!;
    expect(group.getAttribute("aria-label")).toBe("Reading mode");
    const buttons = [...group.querySelectorAll("button")];
    expect(buttons.map((b) => b.getAttribute("aria-label"))).toEqual(["Paged", "Scrolled"]);
    for (const button of buttons) {
      expect(button.querySelector("svg")?.getAttribute("aria-hidden")).toBe("true");
      expect(button.textContent?.trim()).toBe("");
      expect(button.tabIndex).toBe(0);
      expect(button.disabled).toBe(false);
    }
  });

  it("shows the name of a mode as its tooltip", async () => {
    const { fixture, el } = await render(await sample());
    const button = modeButton(el, "Scrolled");

    button.dispatchEvent(new Event("focus"));
    button.dispatchEvent(new MouseEvent("mouseenter"));
    await settle(fixture);
    await new Promise((resolve) => setTimeout(resolve, 600));

    expect(document.body.textContent).toContain("Scrolled");
  });

  it("marks the active mode as pressed", async () => {
    const { fixture, el } = await render(await sample());
    const pressed = () => [
      modeButton(el, "Paged").getAttribute("aria-pressed"),
      modeButton(el, "Scrolled").getAttribute("aria-pressed"),
    ];
    expect(pressed()).toEqual(["true", "false"]);

    modeButton(el, "Scrolled").click();
    await settle(fixture);

    expect(pressed()).toEqual(["false", "true"]);
  });

  it("keeps a mode when its button is pressed again", async () => {
    const { fixture, el } = await render(await sample());

    modeButton(el, "Paged").click();
    await settle(fixture);

    expect(setFlow).not.toHaveBeenCalled();
    expect(modeButton(el, "Paged").getAttribute("aria-pressed")).toBe("true");
  });

  it("switches between paged and scrolled reading", async () => {
    const { fixture, el } = await render(await sample());

    modeButton(el, "Scrolled").click();
    await settle(fixture);

    expect(setFlow).toHaveBeenCalledWith("scrolled");
    expect(view.setAttribute).toHaveBeenLastCalledWith("flow", "scrolled");
    expect(modeButton(el, "Scrolled").getAttribute("aria-pressed")).toBe("true");
    expect(modeButton(el, "Paged").getAttribute("aria-pressed")).toBe("false");
  });

  it("turns the page with the keys and the buttons", async () => {
    const { el } = await render(await sample());
    const reader = el.querySelector<HTMLElement>(".reader")!;
    const press = (key: string, init: KeyboardEventInit = {}) =>
      reader.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, ...init }));

    press("PageDown");
    press("ArrowRight");
    press(" ");
    expect(view.next).toHaveBeenCalledTimes(3);
    press("PageUp");
    press("ArrowLeft");
    press(" ", { shiftKey: true });
    expect(view.prev).toHaveBeenCalledTimes(3);

    press("a");
    press("ArrowRight", { ctrlKey: true });
    expect(view.next).toHaveBeenCalledTimes(3);

    el.querySelector<HTMLButtonElement>(".next")!.click();
    el.querySelector<HTMLButtonElement>(".prev")!.click();
    expect(view.next).toHaveBeenCalledTimes(4);
    expect(view.prev).toHaveBeenCalledTimes(4);
  });

  it("turns the page with a click on the zones at the edges of the stage", async () => {
    const { el } = await render(await sample());
    const zones = [...el.querySelectorAll<HTMLButtonElement>(".page .turn")];

    expect(zones.map((z) => z.getAttribute("aria-label"))).toEqual(["Previous page", "Next page"]);
    for (const zone of zones) {
      expect(zone.closest(".stage")).toBeNull();
      expect(zone.querySelector("svg")?.getAttribute("aria-hidden")).toBe("true");
      expect(zone.textContent?.trim()).toBe("");
      expect(zone.tabIndex).toBe(0);
      expect(zone.disabled).toBe(false);
    }
    zones[1]!.click();
    expect([view.prev.mock.calls.length, view.next.mock.calls.length]).toEqual([0, 1]);
    zones[0]!.click();
    expect([view.prev.mock.calls.length, view.next.mock.calls.length]).toEqual([1, 1]);
  });

  it("hides the zones in scrolled mode, and keeps the progress line", async () => {
    const { fixture, el } = await render(await sample());

    flow.set("scrolled");
    await settle(fixture);
    expect(el.querySelector(".turn")).toBeNull();
    expect(el.querySelector(".progress")).not.toBeNull();

    flow.set("paginated");
    await settle(fixture);
    expect(el.querySelectorAll(".turn")).toHaveLength(2);
  });

  it("shows the chapter and the percent of the position and follows page turns", async () => {
    const { fixture, el } = await render(await sample());
    const line = () => [...el.querySelectorAll(".progress span")].map((s) => s.textContent?.trim());
    const turnTo = (fraction: number | undefined, label: string) => {
      el.querySelector("foliate-view")!.dispatchEvent(
        new CustomEvent("relocate", {
          detail: { fraction, tocItem: { href: "OEBPS/chapter-1.xhtml", label } },
        }),
      );
      fixture.detectChanges();
    };
    expect(line()).toEqual([""]);

    turnTo(0, "Chapter 1");
    expect(line()).toEqual(["Chapter 1", "0 %"]);
    turnTo(0.426, "Chapter 2");
    expect(line()).toEqual(["Chapter 2", "43 %"]);
    turnTo(1, "Chapter 2");
    expect(line()).toEqual(["Chapter 2", "100 %"]);
    turnTo(undefined, "Chapter 2");
    expect(line()).toEqual(["Chapter 2"]);
  });

  it("starts the next book without a percent", async () => {
    const { fixture, el } = await render(await sample());
    el.querySelector("foliate-view")!.dispatchEvent(
      new CustomEvent("relocate", { detail: { fraction: 0.5 } }),
    );
    await settle(fixture);

    TestBed.inject(CURRENT_TAB).epub.set(await sample());
    await settle(fixture);

    expect(el.querySelector(".progress-percent")).toBeNull();
  });

  it("leaves Space to a button that has the focus", async () => {
    const { el } = await render(await sample());
    const button = el.querySelector<HTMLButtonElement>(".next")!;

    button.dispatchEvent(new KeyboardEvent("keydown", { key: " ", bubbles: true }));

    expect(view.next).not.toHaveBeenCalled();
  });

  it("turns the page with keys pressed anywhere in the component, and in a chapter", async () => {
    const { el } = await render(await sample());
    const press = (target: EventTarget, key: string) =>
      target.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true }));

    press(el.querySelector(".toc .entry")!, "ArrowRight");
    press(modeButton(el, "Paged"), "ArrowLeft");
    press(el, "PageDown");
    expect(view.next).toHaveBeenCalledTimes(2);
    expect(view.prev).toHaveBeenCalledTimes(1);

    const doc = document.implementation.createHTMLDocument();
    el.querySelector("foliate-view")!.dispatchEvent(new CustomEvent("load", { detail: { doc } }));
    press(doc, "ArrowRight");
    expect(view.next).toHaveBeenCalledTimes(3);
  });

  it("leaves the keys typed into a field alone", async () => {
    const { el } = await render(await sample());
    const input = el.appendChild(document.createElement("input"));

    input.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true }));

    expect(view.next).not.toHaveBeenCalled();
  });

  it("focuses the reader once the book is open, without scrolling", async () => {
    const focus = vi.spyOn(HTMLElement.prototype, "focus");
    view.init.mockImplementation(async () => {
      (document.activeElement as HTMLElement).blur();
      focus.mockClear();
    });

    const { el } = await render(await sample());

    expect(document.activeElement).toBe(el.querySelector(".reader"));
    expect(focus).toHaveBeenCalledWith({ preventScroll: true });
    focus.mockRestore();
  });

  it("leaves the focus alone while another tab is active", async () => {
    const { el } = await render(await sample(), { active: false });

    expect(view.init).toHaveBeenCalled();
    expect(el.contains(document.activeElement)).toBe(false);
  });

  it("focuses the reader when its tab becomes active", async () => {
    const { fixture, el, tab } = await render(await sample(), { active: false });

    activeTab.set(tab);
    await settle(fixture);

    expect(document.activeElement).toBe(el.querySelector(".reader"));
  });

  it("keeps the focus on a control of the book when its tab becomes active", async () => {
    const { fixture, el, tab } = await render(await sample(), { active: false });
    const button = modeButton(el, "Scrolled");
    button.focus();

    activeTab.set(tab);
    await settle(fixture);

    expect(document.activeElement).toBe(button);
  });

  it("focuses the reader after a jump from the table of contents", async () => {
    const { el } = await render(await sample());
    const entry = el.querySelector<HTMLButtonElement>(".toc .entry")!;
    entry.focus();

    entry.click();

    expect(document.activeElement).toBe(el.querySelector(".reader"));
  });

  it.each(["iframe", "foliate-view"])(
    "takes the focus back when the window blurs to the %s of the book",
    async (name) => {
      const { el } = await render(await sample());
      const stage = el.querySelector(".stage")!;
      const frame =
        name === "iframe"
          ? stage.appendChild(document.createElement("iframe"))
          : stage.querySelector<HTMLElement>(name)!;
      frame.tabIndex = 0;
      frame.focus();
      expect(document.activeElement).toBe(frame);

      window.dispatchEvent(new Event("blur"));

      await vi.waitFor(() => expect(document.activeElement).toBe(el.querySelector(".reader")));
    },
  );

  it("keeps the focus where it is when the window blurs elsewhere", async () => {
    const { el } = await render(await sample());
    const button = el.querySelector<HTMLButtonElement>(".next")!;
    button.focus();

    window.dispatchEvent(new Event("blur"));
    await new Promise((resolve) => setTimeout(resolve));

    expect(document.activeElement).toBe(button);
  });

  it("takes the focus back when the reader loses it to no other element", async () => {
    const { el } = await render(await sample());
    const reader = el.querySelector<HTMLElement>(".reader")!;

    reader.blur();
    expect(document.activeElement).toBe(document.body);

    await vi.waitFor(() => expect(document.activeElement).toBe(reader));
  });

  it("leaves a lost focus alone while another tab is active", async () => {
    const { el } = await render(await sample());
    activeTab.set(otherTab);

    el.querySelector<HTMLElement>(".reader")!.blur();
    await new Promise((resolve) => setTimeout(resolve));

    expect(document.activeElement).toBe(document.body);
  });

  it("lets the focus move from the reader to a control", async () => {
    const { el } = await render(await sample());
    const button = el.querySelector<HTMLButtonElement>(".next")!;

    button.focus();
    await new Promise((resolve) => setTimeout(resolve));

    expect(document.activeElement).toBe(button);
  });

  /** The layout attributes the renderer has after all calls. */
  const attributes = () => Object.fromEntries(view.setAttribute.mock.calls as [string, string][]);

  it("lays the book out in two columns of the line width in paged mode", async () => {
    await render(await sample());

    expect(attributes()).toEqual({
      flow: "paginated",
      "max-inline-size": "720px",
      "max-column-count": "2",
      margin: "32px",
      gap: "4.000%",
    });
    // The layout is there before the first text is shown.
    expect(view.setAttribute.mock.invocationCallOrder.at(-1)!).toBeLessThan(
      view.init.mock.invocationCallOrder[0],
    );
  });

  it("lays the book out in one column in scrolled mode", async () => {
    flow.set("scrolled");

    await render(await sample());

    expect(attributes()).toMatchObject({
      flow: "scrolled",
      "max-inline-size": "720px",
      "max-column-count": "1",
      gap: "3.846%",
    });
  });

  it("changes the columns with the mode", async () => {
    const { fixture, el } = await render(await sample());
    view.setAttribute.mockClear();

    modeButton(el, "Scrolled").click();
    await settle(fixture);

    expect(view.setAttribute.mock.calls).toEqual([
      ["max-column-count", "1"],
      ["gap", "3.846%"],
      ["flow", "scrolled"],
    ]);
  });

  it("keeps the space beside the text when the stage changes its width", async () => {
    await render(await sample());
    view.setAttribute.mockClear();

    resized();
    expect(view.setAttribute).not.toHaveBeenCalled();
    width = 500;
    resized();

    expect(view.setAttribute.mock.calls).toEqual([["gap", "8.000%"]]);
  });

  it("takes the padding of a note from the theme tokens", async () => {
    const { fixture } = await render(await sample());

    appStyle(":root { --nixe-content-padding-x: 20px; --nixe-content-padding-top: 1rem; }");
    await settle(fixture);

    expect(attributes()).toMatchObject({ gap: "2.000%", margin: "16px" });
  });

  it("keeps the margins of a book where the mobile layout narrows those of a note", async () => {
    const { fixture } = await render(await sample());

    appStyle(
      ":root { --nixe-content-padding-x: 1rem; --nixe-book-padding-x: 20px; --nixe-content-padding-top: 1rem; }",
    );
    await settle(fixture);

    expect(attributes()).toMatchObject({ gap: "2.000%" });
  });

  it("stops watching the size when the tab closes", async () => {
    const { fixture } = await render(await sample());
    disconnected.mockClear();

    fixture.destroy();

    expect(disconnected).toHaveBeenCalled();
  });

  it("shows the reason when the book cannot be laid out", async () => {
    view.open.mockRejectedValue(new Error("bad spine"));

    const { el } = await render(await sample());

    expect(el.querySelector("[role=alert]")?.textContent).toContain("bad spine");
  });

  it("closes the view with the tab", async () => {
    const { fixture, el } = await render(await sample());

    fixture.destroy();

    expect(view.close).toHaveBeenCalled();
    expect(el.querySelector("foliate-view")).toBeNull();
  });

  describe("the table of contents", () => {
    const toc = (el: HTMLElement) => el.querySelector<HTMLElement>(".toc");
    const toggle = (el: HTMLElement) =>
      el.querySelector<HTMLButtonElement>(".head .toc-toggle button")!;
    const edge = (el: HTMLElement) =>
      el.querySelector<HTMLElement>("app-panel-resizer hx-splitter");

    it("has the stored width and a resize edge before the book", async () => {
      epubTocWidth.set(300);

      const { el } = await render(await sample());

      expect(toc(el)!.style.width).toBe("300px");
      expect(edge(el)!.getAttribute("aria-label")).toBe("Resize table of contents");
      expect(edge(el)!.parentElement!.previousElementSibling).toBe(toc(el));
      expect(edge(el)!.parentElement!.nextElementSibling?.classList.contains("reader")).toBe(true);
    });

    it("keeps the width the edge sets, also for the next opening of the book", async () => {
      const book = await sample();
      const { fixture, el } = await render(book);

      edge(el)!.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight" }));
      await settle(fixture);

      expect(epubTocWidth()).toBe(236);
      expect(toc(el)!.style.width).toBe("236px");
      fixture.destroy();
      expect(toc((await render(book)).el)!.style.width).toBe("236px");
    });

    it("leaves a narrow reader room for the book and keeps the stored width", async () => {
      epubTocWidth.set(400);
      width = 500;

      const { fixture, el } = await render(await sample());

      expect(toc(el)!.style.width).toBe("260px");
      width = 1000;
      resized();
      await settle(fixture);
      expect(toc(el)!.style.width).toBe("400px");
      expect(epubTocWidth()).toBe(400);
    });

    it("is hidden and shown by the button in the header, without opening the book again", async () => {
      const { fixture, el } = await render(await sample());
      const book = el.querySelector("foliate-view");
      expect(toggle(el).getAttribute("aria-pressed")).toBe("true");
      expect(toggle(el).getAttribute("aria-label")).toBe("Table of contents");
      const tooltip = fixture.debugElement.query(By.css(".toc-toggle")).injector.get(HxTooltip);
      expect(tooltip.text()).toBe("Table of contents");

      toggle(el).click();
      await settle(fixture);

      expect(epubTocVisible()).toBe(false);
      expect(toc(el)).toBeNull();
      expect(edge(el)).toBeNull();
      expect(toggle(el).getAttribute("aria-pressed")).toBe("false");
      expect(tooltip.text()).toBe("Table of contents");

      el.querySelector("foliate-view")!.dispatchEvent(
        new CustomEvent("relocate", { detail: { tocItem: { href: "chapter2.xhtml" } } }),
      );
      scrolled.length = 0;
      toggle(el).click();
      await settle(fixture);

      expect(toc(el)).not.toBeNull();
      expect(el.querySelector("foliate-view")).toBe(book);
      expect(view.open).toHaveBeenCalledTimes(1);
      expect(view.init).toHaveBeenCalledTimes(1);
      expect(view.goTo).not.toHaveBeenCalled();
    });

    it("stays hidden when a book opens", async () => {
      epubTocVisible.set(false);

      const { el } = await render(await sample());

      expect(toc(el)).toBeNull();
      expect(el.querySelector("foliate-view")).not.toBeNull();
    });
  });

  describe("highlights", () => {
    const CFI_A = "epubcfi(/6/4!/4/2,/1:0,/1:4)";
    const CFI_B = "epubcfi(/6/6!/4/2,/1:0,/1:4)";
    const stored = (over: Partial<Highlight> = {}): Highlight => ({
      id: "20261202T101500Z-000000",
      kind: "epub",
      root: "Books",
      path: "sample.epub",
      created: "2026-12-02T10:15:00+00:00",
      cfi: CFI_A,
      url: null,
      page: null,
      prefix: null,
      suffix: null,
      quote: "This",
      comment: "",
      ...over,
    });
    const frames: HTMLIFrameElement[] = [];
    afterEach(() => {
      for (const frame of frames.splice(0)) frame.remove();
    });

    /**
     * A chapter on screen in section `index`, as `getContents` reports it: a frame document with
     * text, and CFIs that resolve to the characters `[start, end)` of that text.
     */
    function chapter(index = 1) {
      const frame = document.body.appendChild(document.createElement("iframe"));
      frames.push(frame);
      const doc = frame.contentDocument!;
      doc.body.innerHTML = "<p>This is chapter 1 of the book.</p>";
      const text = doc.querySelector("p")!.firstChild!;
      const range = (start: number, end: number) => {
        const r = doc.createRange();
        r.setStart(text, start);
        r.setEnd(text, end);
        return r;
      };
      const anchors = new Map<string, [number, number, number]>([
        [CFI_A, [index, 0, 4]],
        [CFI_B, [index + 1, 0, 4]],
      ]);
      view.getContents.mockReturnValue([{ index, doc, overlayer: {} }]);
      view.resolveCFI.mockImplementation((cfi: string) => {
        const at = anchors.get(cfi);
        if (!at) throw new Error(`no CFI ${cfi}`);
        return { index: at[0], anchor: (d: Document) => (d === doc ? range(at[1], at[2]) : null) };
      });
      const select = (start: number, end: number) => {
        const selection = doc.getSelection()!;
        selection.removeAllRanges();
        selection.addRange(range(start, end));
      };
      return { doc, select, anchors };
    }

    async function open() {
      const result = await render(await sample());
      const reader = result.tab.epubReader!;
      const foliate = () => result.el.querySelector("foliate-view")!;
      const overlay = (index: number) =>
        foliate().dispatchEvent(new CustomEvent("create-overlay", { detail: { index } }));
      return { ...result, reader, foliate, overlay };
    }

    const drawn = () => view.addAnnotation.mock.calls.map(([a]) => (a as { value: string }).value);

    it("loads the highlights of the book by its root and path and draws those of a laid-out section", async () => {
      store.list.mockResolvedValue([
        stored(),
        stored({ id: "20261202T101500Z-000001", cfi: CFI_B }),
      ]);
      chapter(1);

      const { overlay } = await open();
      expect(locate).toHaveBeenCalledWith("/v/sample.epub");
      expect(store.list).toHaveBeenCalledWith("Books", "sample.epub");

      overlay(1);
      expect(drawn()).toEqual([CFI_A]);
      // Another chapter, and the same one again after a restyle or a page turn back into it.
      overlay(2);
      overlay(1);
      expect(drawn()).toEqual([CFI_A, CFI_B, CFI_A]);
    });

    it("loads the highlights before the first section is laid out", async () => {
      let listed = false;
      store.list.mockImplementation(async () => {
        await Promise.resolve();
        listed = true;
        return [];
      });
      view.init.mockImplementation(async () => {
        expect(listed).toBe(true);
      });
      await open();
      expect(view.init).toHaveBeenCalled();
    });

    it("draws a highlight with the color of the theme token", async () => {
      appStyle(":root { --nixe-highlight-color: #ffcc00; }");
      const { foliate } = await open();
      const draw = vi.fn();
      const { Overlayer } = await import("foliate-js/overlayer.js");

      foliate().dispatchEvent(
        new CustomEvent("draw-annotation", { detail: { draw, annotation: { value: CFI_A } } }),
      );

      expect(draw).toHaveBeenCalledWith(Overlayer.highlight, { color: "#ffcc00" });
    });

    it("draws nothing of a load that ends after the tab switched to another book", async () => {
      let resolveFirst: (list: Highlight[]) => void = () => undefined;
      store.list.mockImplementationOnce(
        () => new Promise<Highlight[]>((resolve) => (resolveFirst = resolve)),
      );
      chapter(1);
      const book = await sample();
      const first = await render(book);
      first.tab.epub.set({ ...book, path: "/v/other.epub" });
      await settle(first.fixture);
      await vi.waitFor(() => expect(view.open).toHaveBeenCalledTimes(2));
      await settle(first.fixture);

      resolveFirst([stored()]);
      await settle(first.fixture);
      first.el
        .querySelector("foliate-view")!
        .dispatchEvent(new CustomEvent("create-overlay", { detail: { index: 1 } }));

      expect(drawn()).toEqual([]);
    });

    it("loads no highlights for a fixed-layout book or a book outside every root", async () => {
      layout.fixed = true;
      await open();
      layout.fixed = false;
      locate.mockReturnValue(null);
      await open();
      expect(store.list).not.toHaveBeenCalled();
    });

    it("highlights the selection: stores the CFI, the text and no comment, and draws it", async () => {
      const { select, doc } = chapter(1);
      view.getCFI.mockReturnValue(CFI_A);
      store.add.mockImplementation(async (h) => stored({ quote: h.quote }));
      const { reader } = await open();
      select(0, 4);

      await reader.highlightSelection(false);

      expect(view.getCFI).toHaveBeenCalledWith(1, expect.any(Object));
      expect(store.add).toHaveBeenCalledWith({
        kind: "epub",
        root: "Books",
        path: "sample.epub",
        cfi: CFI_A,
        quote: "This",
        comment: "",
      });
      expect(store.askComment).not.toHaveBeenCalled();
      expect(drawn()).toEqual([CFI_A]);
      expect(doc.getSelection()!.rangeCount).toBe(0);
    });

    it("asks for the comment first; Cancel writes nothing", async () => {
      const { select } = chapter(1);
      view.getCFI.mockReturnValue(CFI_A);
      store.add.mockImplementation(async (h) => stored({ comment: h.comment ?? "" }));
      const { reader } = await open();
      select(0, 4);

      store.askComment.mockResolvedValue(null);
      await reader.highlightSelection(true);
      expect(store.askComment).toHaveBeenCalledWith("Highlight with comment");
      expect(store.add).not.toHaveBeenCalled();

      store.askComment.mockResolvedValue("My note");
      await reader.highlightSelection(true);
      expect(store.add).toHaveBeenCalledWith(expect.objectContaining({ comment: "My note" }));
      expect(drawn()).toEqual([CFI_A]);
    });

    it("writes nothing and says why without a selection, in a fixed layout and outside every root", async () => {
      const { select } = chapter(1);
      const { reader } = await open();

      await reader.highlightSelection(false);
      expect(store.inform).toHaveBeenLastCalledWith(HIGHLIGHT_MESSAGES.noSelection);
      // A caret is no selection either.
      select(3, 3);
      await reader.highlightSelection(false);
      expect(store.inform).toHaveBeenLastCalledWith(HIGHLIGHT_MESSAGES.noSelection);

      select(0, 4);
      layout.fixed = true;
      await reader.highlightSelection(false);
      expect(store.inform).toHaveBeenLastCalledWith(HIGHLIGHT_MESSAGES.fixedLayout);
      await reader.editHighlightComment();
      expect(store.inform).toHaveBeenLastCalledWith(HIGHLIGHT_MESSAGES.fixedLayout);
      layout.fixed = false;

      locate.mockReturnValue(null);
      const outside = await open();
      await outside.reader.highlightSelection(true);
      expect(store.inform).toHaveBeenLastCalledWith(HIGHLIGHT_MESSAGES.outsideRoots);
      await outside.reader.removeHighlight();
      expect(store.inform).toHaveBeenLastCalledWith(HIGHLIGHT_MESSAGES.outsideRoots);

      expect(store.add).not.toHaveBeenCalled();
      expect(store.askComment).not.toHaveBeenCalled();
      expect(store.remove).not.toHaveBeenCalled();
      expect(drawn()).toEqual([]);
    });

    it("writes the note of the highlights from the entry of the header (#826)", async () => {
      vi.spyOn(HxMenu.prototype, "toggle").mockImplementation(() => undefined);
      const { el, fixture } = await open();
      el.querySelector<HTMLButtonElement>(".head button.highlight-menu")!.click();
      const entry = (fixture.componentInstance as unknown as { menuItems(): HxMenuItem[] })
        .menuItems()
        .find((item) => item.label === "Create note from highlights")!;

      entry.command!({} as never);
      await settle(fixture);

      expect(highlightsNote.createNote).toHaveBeenCalledWith({
        kind: "epub",
        root: "Books",
        path: "sample.epub",
        title: "Nixe Sample Book",
      });
    });

    it("writes no note of the highlights of a book outside every root (#826)", async () => {
      locate.mockReturnValue(null);
      const { reader } = await open();

      await reader.createNoteFromHighlights();

      expect(highlightsNote.createNote).not.toHaveBeenCalled();
      expect(store.inform).toHaveBeenLastCalledWith(HIGHLIGHT_MESSAGES.outsideRoots);
    });

    it("draws nothing when the write fails", async () => {
      const { select } = chapter(1);
      view.getCFI.mockReturnValue(CFI_A);
      store.add.mockResolvedValue(null);
      const { reader, overlay } = await open();
      select(0, 4);

      await reader.highlightSelection(false);
      overlay(1);

      expect(drawn()).toEqual([]);
    });

    it("edits the comment of the highlight the selection overlaps", async () => {
      store.list.mockResolvedValue([stored({ comment: "old" })]);
      const { select } = chapter(1);
      store.setComment.mockImplementation(async (id, comment) => stored({ id, comment }));
      store.askComment.mockResolvedValue("new");
      const { reader } = await open();

      select(2, 10);
      await reader.editHighlightComment();

      expect(store.askComment).toHaveBeenCalledWith("Edit highlight comment", "old");
      expect(store.setComment).toHaveBeenCalledWith("20261202T101500Z-000000", "new");
      // The next edit starts from the new comment.
      await reader.editHighlightComment();
      expect(store.askComment).toHaveBeenLastCalledWith("Edit highlight comment", "new");
    });

    it("says so when the selection overlaps no highlight", async () => {
      store.list.mockResolvedValue([stored()]);
      const { select } = chapter(1);
      const { reader } = await open();

      select(4, 10);
      await reader.editHighlightComment();
      expect(store.inform).toHaveBeenLastCalledWith(HIGHLIGHT_MESSAGES.noHighlight);
      await reader.removeHighlight();
      expect(store.inform).toHaveBeenLastCalledWith(HIGHLIGHT_MESSAGES.noHighlight);
      expect(store.askComment).not.toHaveBeenCalled();
      expect(store.remove).not.toHaveBeenCalled();
    });

    it("removes the overlapped highlight and its drawing; Undo draws it again", async () => {
      store.list.mockResolvedValue([stored()]);
      const { select } = chapter(1);
      let restore: (back: Highlight) => void = () => undefined;
      store.remove.mockImplementation(async (_h, restored) => {
        restore = restored;
        return true;
      });
      const { reader, overlay } = await open();

      select(0, 2);
      await reader.removeHighlight();

      expect(store.remove).toHaveBeenCalledWith(stored(), expect.any(Function));
      expect(view.deleteAnnotation).toHaveBeenCalledWith({ value: CFI_A });
      overlay(1);
      expect(drawn()).toEqual([]);

      restore(stored({ id: "20261202T101500Z-000009" }));
      expect(drawn()).toEqual([CFI_A]);
      overlay(1);
      expect(drawn()).toEqual([CFI_A, CFI_A]);
    });

    it("keeps the drawing when the file cannot be removed", async () => {
      store.list.mockResolvedValue([stored()]);
      const { select } = chapter(1);
      store.remove.mockResolvedValue(false);
      const { reader, overlay } = await open();

      select(0, 4);
      await reader.removeHighlight();
      overlay(1);

      expect(view.deleteAnnotation).not.toHaveBeenCalled();
      expect(drawn()).toEqual([CFI_A]);
    });

    it("runs a bound command for a key pressed in the book frame", async () => {
      const run = vi.fn();
      const { foliate, fixture } = await open();
      fixture.debugElement.injector
        .get(CommandRegistry)
        .register({ id: "test-highlight", group: "Edit", title: "T", keys: ["Mod+Shift+H"], run });
      const { doc } = chapter(1);
      foliate().dispatchEvent(new CustomEvent("load", { detail: { doc } }));

      const key = new KeyboardEvent("keydown", {
        key: "H",
        code: "KeyH",
        ctrlKey: true,
        shiftKey: true,
        cancelable: true,
      });
      doc.dispatchEvent(key);

      expect(run).toHaveBeenCalled();
      expect(key.defaultPrevented).toBe(true);
    });

    describe("menus", () => {
      /** Opens the book, loads the chapter frame and spies on the popup menu. */
      async function menus(highlights: Highlight[] = []) {
        store.list.mockResolvedValue(highlights);
        const frame = chapter(1);
        // jsdom has no layout: every range covers the box (0, 0)-(100, 20).
        (frame.doc.defaultView!.Range.prototype as Partial<Range>).getClientRects = () =>
          [{ left: 0, right: 100, top: 0, bottom: 20 }] as unknown as DOMRectList;
        const showAt = vi.spyOn(HxMenu.prototype, "showAt").mockImplementation(() => undefined);
        const toggle = vi.spyOn(HxMenu.prototype, "toggle").mockImplementation(() => undefined);
        const hide = vi.spyOn(HxMenu.prototype, "hide").mockImplementation(() => undefined);
        const opened = await open();
        opened.foliate().dispatchEvent(new CustomEvent("load", { detail: { doc: frame.doc } }));
        const items = () =>
          (
            opened.fixture.componentInstance as unknown as { menuItems(): HxMenuItem[] }
          ).menuItems();
        const labels = () => items().map((i) => (i.separator ? "-" : i.label));
        const fire = (type: string, init: MouseEventInit = {}) => {
          const event = new MouseEvent(type, {
            bubbles: true,
            cancelable: true,
            clientX: 10,
            clientY: 10,
            ...init,
          });
          frame.doc.querySelector("p")!.dispatchEvent(event);
          return event;
        };
        return { ...opened, ...frame, showAt, toggle, hide, items, labels, fire };
      }

      it("offers Highlight and Highlight with comment on a right click on a selection", async () => {
        const m = await menus();
        m.select(0, 4);

        const event = m.fire("contextmenu");

        expect(event.defaultPrevented).toBe(true);
        expect(m.labels()).toEqual(["Highlight", "Highlight with comment"]);
        expect(m.showAt).toHaveBeenCalledWith({ x: 10, y: 10 }, expect.any(HTMLElement));
        view.getCFI.mockReturnValue(CFI_A);
        store.add.mockImplementation(async () => stored());
        m.items()[0]!.command!({} as never);
        await vi.waitFor(() => expect(store.add).toHaveBeenCalled());
      });

      it("shows the comment, Edit comment and Remove highlight on a right click on a highlight", async () => {
        const m = await menus([stored({ comment: "a remark" })]);

        const event = m.fire("contextmenu");

        expect(event.defaultPrevented).toBe(true);
        expect(m.labels()).toEqual(["a remark", "Edit comment", "Remove highlight"]);
        expect(m.items()[0]!.disabled).toBe(true);
        store.setComment.mockImplementation(async (id, comment) => stored({ id, comment }));
        store.askComment.mockResolvedValue("new");
        m.items()[1]!.command!({} as never);
        await vi.waitFor(() =>
          expect(store.setComment).toHaveBeenCalledWith(expect.any(String), "new"),
        );
        store.remove.mockResolvedValue(true);
        m.items()[2]!.command!({} as never);
        await vi.waitFor(() => expect(store.remove).toHaveBeenCalled());
      });

      it("closes the menu on a pointer down in the frame and before it opens at another point", async () => {
        const m = await menus([stored()]);

        m.fire("pointerdown");
        expect(m.hide).toHaveBeenCalledWith(false);

        m.hide.mockClear();
        m.showAt.mockClear();
        m.fire("contextmenu");
        m.fire("contextmenu", { clientX: 20, clientY: 20 });

        expect(m.showAt).toHaveBeenCalledTimes(2);
        expect(m.hide).toHaveBeenCalledTimes(2);
        expect(m.hide.mock.invocationCallOrder[1]).toBeLessThan(
          m.showAt.mock.invocationCallOrder[1]!,
        );
      });

      it("opens the menu of a highlight with a click, but not with a click at another place", async () => {
        const m = await menus([stored()]);

        m.fire("click", { clientX: 500 });
        expect(m.showAt).not.toHaveBeenCalled();
        m.fire("click");

        expect(m.labels()).toEqual(["No comment", "Edit comment", "Remove highlight"]);
        expect(m.showAt).toHaveBeenCalledTimes(1);
      });

      it("leaves a right click without a selection or highlight, and a click into a selection, alone", async () => {
        const m = await menus();

        expect(m.fire("contextmenu").defaultPrevented).toBe(false);
        m.select(0, 4);
        m.fire("click");

        expect(m.showAt).not.toHaveBeenCalled();
      });

      it("offers no frame menu for a fixed layout or a book outside every root", async () => {
        layout.fixed = true;
        const fixed = await menus([stored()]);
        expect(fixed.fire("contextmenu").defaultPrevented).toBe(false);
        layout.fixed = false;
        locate.mockReturnValue(null);
        const outside = await menus([stored()]);
        expect(outside.fire("contextmenu").defaultPrevented).toBe(false);
      });

      it("has a header button with a name that offers the same entries for the selection", async () => {
        const m = await menus([stored()]);
        const button = m.el.querySelector<HTMLButtonElement>("button.highlight-menu")!;
        expect(button.getAttribute("aria-label")).toBe("Highlights");

        button.click();

        expect(m.labels()).toEqual([
          "Highlight",
          "Highlight with comment",
          "-",
          "Edit comment",
          "Remove highlight",
          "-",
          "Create note from highlights",
        ]);
        expect(m.toggle).toHaveBeenCalled();
        // Without a selection a command says why nothing happens.
        m.items()[0]!.command!({} as never);
        expect(store.inform).toHaveBeenCalledWith(HIGHLIGHT_MESSAGES.noSelection);
      });
    });

    it("is the reader of its tab while it lives", async () => {
      const { fixture, tab, reader } = await open();
      expect(reader).toBe(fixture.componentInstance);
      fixture.destroy();
      expect(tab.epubReader).toBeNull();
    });
  });

  it("shows an empty state without a book", async () => {
    const { el } = await render(null);

    expect(el.textContent).toContain("No book");
    expect(el.querySelector("foliate-view")).toBeNull();
  });
});
