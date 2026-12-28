// @vitest-environment jsdom
import "@angular/compiler";
import { readFileSync } from "node:fs";
import { ApplicationRef, signal } from "@angular/core";
import { TestBed } from "@angular/core/testing";
import { By } from "@angular/platform-browser";
import { HxMenu, HxMessageService, HxSelect, HxTooltip } from "@gravionlabs/helix-ui";
import { BrowserTestingModule, platformBrowserTesting } from "@angular/platform-browser/testing";
import { beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn() }));
vi.mock("@tauri-apps/plugin-dialog", () => ({ open: vi.fn() }));

import { BookmarksService } from "../../core/bookmarks/bookmarks.service";
import type { SearchHit } from "../../core/file/backend";
import { backend } from "../../core/file/backend";
import { DocumentService } from "../../core/file/document.service";
import { ReaderTabsService } from "../../core/links/reader-tabs.service";
import { TabsService } from "../../core/tabs/tabs.service";
import { ReplaceService } from "../../core/index/replace.service";
import type { SavedSearch } from "../../core/index/saved-searches.service";
import { SavedSearchesService } from "../../core/index/saved-searches.service";
import type { SearchState } from "../../core/index/search.service";
import { SearchService, segments } from "../../core/index/search.service";
import { WorkspaceService } from "../../core/workspace/workspace.service";
import { WorkspacesService } from "../../core/workspace/workspaces.service";
import { SearchComponent } from "./search.component";
import { pressArrow } from "../../../testing/list-keys";

const hit: SearchHit = {
  path: "work/b.md",
  title: "b",
  modified: 100,
  matches: 5,
  snippets: [
    { line: 4, text: "a \u0001quick\u0002 note" },
    { line: 9, text: "\u0001quick\u0002ly" },
  ],
};

function replaceMock(enabled: boolean, notes: unknown[] = []) {
  return {
    enabled: signal(enabled),
    replacement: signal(""),
    regex: signal(false),
    caseSensitive: signal(false),
    wholeWord: signal(false),
    notes: signal(notes),
    error: signal<string | null>(null),
    busy: signal(false),
    totals: signal({ notes: notes.length, replacements: notes.length }),
    isNoteExcluded: vi.fn().mockReturnValue(false),
    isMatchExcluded: vi.fn().mockReturnValue(false),
    toggleNote: vi.fn(),
    toggleMatch: vi.fn(),
    toggle: vi.fn(),
    refresh: vi.fn(),
    apply: vi.fn().mockResolvedValue(null),
  };
}

function tick(): void {
  TestBed.inject(ApplicationRef).tick();
}

function render(
  state: SearchState,
  hits: SearchHit[],
  replace = replaceMock(false),
  roots: { path: string; name: string }[] | null = null,
  openPath: string | null = null,
  text = "quick",
  savedSearches: SavedSearch[] = [],
) {
  const open = vi.fn().mockResolvedValue(undefined);
  const openPinned = vi.fn().mockResolvedValue(undefined);
  const openReader = vi.fn().mockResolvedValue(undefined);
  const setQuery = vi.fn();
  const close = vi.fn();
  const bookmarkSearch = vi.fn();
  const openMindMap = vi.fn();
  const query = signal(text);
  const recent = signal<readonly string[]>([]);
  const remember = vi.fn();
  const clearRecent = vi.fn(() => recent.set([]));
  const naming = signal(false);
  const saved = {
    searches: signal(savedSearches),
    naming,
    askName: vi.fn(() => {
      naming.set(true);
      return true;
    }),
    save: vi.fn().mockResolvedValue(undefined),
    run: vi.fn(),
    rename: vi.fn(async (name: string, next: string) => {
      saved.searches.update((all) => all.map((s) => (s.name === name ? { ...s, name: next } : s)));
      return "renamed" as "renamed" | "taken" | "failed";
    }),
    remove: vi.fn(async (name: string): Promise<(() => Promise<void>) | null> => {
      saved.searches.update((all) => all.filter((s) => s.name !== name));
      return undo;
    }),
  };
  const undo = vi.fn().mockResolvedValue(undefined);
  TestBed.resetTestingModule();
  TestBed.configureTestingModule({
    providers: [
      {
        provide: SearchService,
        useValue: {
          state: signal(state),
          hits: signal(hits),
          query,
          visible: signal(true),
          key: signal("k"),
          refresh: vi.fn(),
          setQuery,
          close,
          recent,
          remember,
          clearRecent,
        },
      },
      { provide: ReplaceService, useValue: replace },
      { provide: DocumentService, useValue: { path: signal(openPath) } },
      {
        provide: TabsService,
        useValue: { openPreview: open, openPinned, openMindMap },
      },
      { provide: ReaderTabsService, useValue: { open: openReader } },
      { provide: SavedSearchesService, useValue: saved },
      { provide: BookmarksService, useValue: { bookmarkSearch } },
      {
        provide: WorkspaceService,
        useValue: {
          vaultRoot: signal("/vault"),
          extraRoots: signal([{ name: "Books", dirPath: "/books" }]),
        },
      },
      { provide: WorkspacesService, useValue: { searchRoots: signal(roots) } },
    ],
  });
  TestBed.overrideComponent(SearchComponent, {
    set: {
      templateUrl: undefined,
      styleUrl: undefined,
      template: readFileSync("src/app/features/search/search.component.html", "utf8"),
    },
  });
  const fixture = TestBed.createComponent(SearchComponent);
  fixture.detectChanges();
  return {
    fixture,
    el: fixture.nativeElement as HTMLElement,
    open,
    openPinned,
    openReader,
    setQuery,
    close,
    bookmarkSearch,
    openMindMap,
    query,
    recent,
    remember,
    clearRecent,
    saved,
    undo,
  };
}

describe("SearchComponent", () => {
  beforeAll(() => {
    TestBed.initTestEnvironment(BrowserTestingModule, platformBrowserTesting());
  });

  it("groups snippets under their note and highlights the matches", () => {
    const { el } = render("ready", [hit]);
    expect(el.querySelectorAll(".hit").length).toBe(1);
    expect(el.querySelector(".name")?.textContent).toContain("b");
    expect([...el.querySelectorAll("mark")].map((m) => m.textContent)).toEqual(["quick", "quick"]);
    expect(segments("x")[0].match).toBe(false);
  });

  it("opens the note at the line of the clicked snippet, or at the top from its title", () => {
    const { el, open } = render("ready", [hit]);
    const snippets = el.querySelectorAll<HTMLButtonElement>("button.snippet");
    snippets[1].click();
    expect(open).toHaveBeenLastCalledWith("/vault/work/b.md", { line: 9 });
    el.querySelector<HTMLButtonElement>("button.note")!.click();
    expect(open).toHaveBeenLastCalledWith("/vault/work/b.md", { line: null });
  });

  describe("recent queries (#1224)", () => {
    const field = (el: HTMLElement) => el.querySelector<HTMLInputElement>("input.query")!;
    const type = (el: HTMLElement, value: string) => {
      field(el).value = value;
      field(el).dispatchEvent(new Event("input"));
    };
    const enter = (el: HTMLElement, isComposing = false) =>
      field(el).dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", isComposing }));

    it("remembers the query on Enter, but not on Enter of a composition", () => {
      const { el, remember } = render("ready", []);
      enter(el, true);
      expect(remember).not.toHaveBeenCalled();
      enter(el);
      expect(remember).toHaveBeenCalledOnce();
    });

    it("remembers the query when a result is opened", () => {
      const { el, remember } = render("ready", [hit]);
      el.querySelector<HTMLButtonElement>("button.note")!.click();
      expect(remember).toHaveBeenCalledOnce();
    });

    it("remembers a query emptied in one step, not while typing or deleting", () => {
      const { el, remember, query } = render("ready", []);
      type(el, "quic");
      type(el, "");
      expect(remember).toHaveBeenCalledOnce();
      remember.mockClear();
      query.set("q");
      type(el, "");
      expect(remember).not.toHaveBeenCalled();
    });

    it("lists them below the saved searches while the field is empty", () => {
      const { el, recent, query, fixture } = render(
        "idle",
        [],
        replaceMock(false),
        null,
        null,
        "",
        [{ name: "Open work", query: "tag:#open" }],
      );
      expect(el.querySelector(".recent")).toBeNull();
      recent.set(["two", "one"]);
      fixture.detectChanges();
      const rows = el.querySelectorAll(".recent [hx-list-row]");
      expect([...rows].map((r) => r.textContent?.trim())).toEqual(["two", "one"]);
      const saved = el.querySelector(".saved")!;
      expect(
        saved.compareDocumentPosition(el.querySelector(".recent")!) &
          Node.DOCUMENT_POSITION_FOLLOWING,
      ).toBeTruthy();
      query.set("x");
      fixture.detectChanges();
      expect(el.querySelector(".recent")).toBeNull();
    });

    it("runs a clicked one again and empties the list with Clear", () => {
      const { el, recent, setQuery, remember, clearRecent, fixture } = render(
        "idle",
        [],
        replaceMock(false),
        null,
        null,
        "",
      );
      recent.set(["two", "one"]);
      fixture.detectChanges();
      el.querySelectorAll<HTMLButtonElement>(".recent [hx-list-row]")[1].click();
      expect(setQuery).toHaveBeenCalledWith("one");
      expect(remember).toHaveBeenCalledWith("one");
      el.querySelector<HTMLButtonElement>("button.clear-recent")!.click();
      fixture.detectChanges();
      expect(clearRecent).toHaveBeenCalled();
      expect(el.querySelector(".recent")).toBeNull();
    });
  });

  describe("a highlight hit", () => {
    const highlightHit = (
      kind: "epub" | "pdf" | "link",
      root: string,
      path: string,
    ): SearchHit => ({
      path: ".nixe/highlights/Emma.epub-1/20261202T101500Z-0a1b2c.md",
      title: path.split("/").pop()!,
      modified: 1,
      matches: 1,
      snippets: [{ line: 8, text: "a \u0001quote\u0002" }],
      highlight: { id: "20261202T101500Z-0a1b2c", kind, root, path },
    });
    const click = async (el: HTMLElement, selector = "button.note") => {
      el.querySelector<HTMLButtonElement>(selector)!.click();
      await vi.waitFor(() => undefined);
      await Promise.resolve();
      await Promise.resolve();
    };

    it("names the source and opens the book at the passage", async () => {
      vi.spyOn(backend, "pathExists").mockResolvedValue(true);
      const { el, openReader, open } = render("ready", [
        highlightHit("epub", "Books", "Novels/Emma.epub"),
      ]);
      expect(el.querySelector("button.note .name")?.textContent).toBe("Emma.epub");
      expect(el.querySelector("button.note .path")?.textContent).toBe("Novels/Emma.epub");
      await click(el);
      expect(openReader).toHaveBeenCalledWith("/books/Novels/Emma.epub", "20261202T101500Z-0a1b2c");
      await click(el, "button.snippet");
      expect(openReader).toHaveBeenCalledTimes(2);
      expect(open).not.toHaveBeenCalled();
    });

    it("opens a PDF at the passage (#829) and a saved link note of the vault", async () => {
      vi.spyOn(backend, "pathExists").mockResolvedValue(true);
      const pdf = render("ready", [highlightHit("pdf", "vault", "Docs/a.pdf")]);
      await click(pdf.el);
      expect(pdf.openReader).toHaveBeenCalledWith("/vault/Docs/a.pdf", "20261202T101500Z-0a1b2c");
      const link = render("ready", [highlightHit("link", "vault", "Links/a.md")]);
      await click(link.el);
      expect(link.open).toHaveBeenCalledWith("/vault/Links/a.md", { line: null });
    });

    it("opens the highlight file when the source is gone or outside the roots", async () => {
      const exists = vi.spyOn(backend, "pathExists").mockResolvedValue(false);
      const gone = render("ready", [highlightHit("epub", "Books", "Novels/Emma.epub")]);
      await click(gone.el);
      expect(gone.openReader).not.toHaveBeenCalled();
      expect(gone.open).toHaveBeenCalledWith(
        "/vault/.nixe/highlights/Emma.epub-1/20261202T101500Z-0a1b2c.md",
        { line: null },
      );
      exists.mockResolvedValue(true);
      const unknown = render("ready", [highlightHit("epub", "Nowhere", "x.epub")]);
      await click(unknown.el);
      expect(unknown.openReader).not.toHaveBeenCalled();
      expect(unknown.open).toHaveBeenCalledTimes(1);
    });
  });

  it("a double click on a result keeps the note in a tab of its own", () => {
    const { el, openPinned } = render("ready", [hit]);
    el.querySelectorAll("button.snippet")[1].dispatchEvent(
      new MouseEvent("dblclick", { bubbles: true }),
    );
    expect(openPinned).toHaveBeenLastCalledWith("/vault/work/b.md", { line: 9 });
    el.querySelector("button.note")!.dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
    expect(openPinned).toHaveBeenLastCalledWith("/vault/work/b.md", { line: null });
  });

  it("marks the result of the open note as current", () => {
    const a: SearchHit = { path: "a.md", title: "a", modified: 1, matches: 0, snippets: [] };
    const { el } = render("ready", [hit, a], undefined, null, "/vault/a.md");
    const notes = el.querySelectorAll("button.note");
    expect(notes[0].getAttribute("aria-current")).toBeNull();
    expect(notes[1].getAttribute("aria-current")).toBe("true");
    expect(notes[1].classList.contains("hx-list-row-current")).toBe(true);
  });

  it("moves through the results and their snippets with the arrows", () => {
    const { el } = render("ready", [hit]);
    const rows = el.querySelectorAll<HTMLButtonElement>("button[hx-list-row]");
    expect(rows).toHaveLength(4);
    rows[0].focus();
    pressArrow(rows[0], "ArrowDown");
    expect(document.activeElement).toBe(rows[1]);
    pressArrow(rows[1], "ArrowDown");
    expect(document.activeElement).toBe(el.querySelectorAll("button.snippet")[0]);
  });

  it("counts the results and the notes above the list", () => {
    const other: SearchHit = {
      path: "a.md",
      title: "a",
      modified: 200,
      matches: 1,
      snippets: [{ line: 1, text: "\u0001quick\u0002" }],
    };
    expect(render("ready", [hit, other]).el.querySelector(".count")?.textContent).toBe(
      "6 results in 2 notes",
    );
    expect(render("ready", [other]).el.querySelector(".count")?.textContent).toBe(
      "1 result in 1 note",
    );
  });

  it("sorts by relevance, name or modified time and keeps the choice", () => {
    localStorage.clear();
    const a: SearchHit = { path: "z/a.md", title: "a", modified: 50, matches: 0, snippets: [] };
    const { el, fixture } = render("ready", [hit, a]);
    const names = () =>
      [...el.querySelectorAll("button.note .name")].map((n) => n.textContent?.trim());
    expect(names()).toEqual(["b", "a"]);
    const choose = (value: string) =>
      fixture.debugElement.query(By.directive(HxSelect)).componentInstance.value.set(value);
    choose("name");
    tick();
    expect(names()).toEqual(["a", "b"]);
    expect(localStorage.getItem("nixe.search.sort")).toBe("name");
    choose("modified");
    tick();
    expect(names()).toEqual(["b", "a"]);
    // a new panel starts with the stored choice
    const again = render("ready", [hit, a]).fixture;
    expect(again.debugElement.query(By.directive(HxSelect)).componentInstance.value()).toBe(
      "modified",
    );
    localStorage.clear();
  });

  it("collapses the snippets of one note and of all notes", () => {
    const { el } = render("ready", [hit]);
    expect(el.querySelectorAll("button.snippet").length).toBe(2);
    el.querySelector<HTMLButtonElement>("button.fold")!.click();
    tick();
    expect(el.querySelectorAll("button.snippet").length).toBe(0);
    el.querySelector<HTMLButtonElement>("button.fold")!.click();
    tick();
    expect(el.querySelectorAll("button.snippet").length).toBe(2);
    el.querySelector<HTMLButtonElement>("button.collapse-all")!.click();
    tick();
    expect(el.querySelectorAll("button.snippet").length).toBe(0);
    expect(el.querySelector("button.collapse-all")?.getAttribute("aria-label")).toBe("Expand all");
    el.querySelector<HTMLButtonElement>("button.collapse-all")!.click();
    tick();
    expect(el.querySelectorAll("button.snippet").length).toBe(2);
  });

  it("lists the operators in a help and inserts the clicked one into the query", () => {
    const { el, setQuery } = render("ready", []);
    expect(el.querySelector(".operators")).toBeNull();
    el.querySelector<HTMLButtonElement>("button.help")!.click();
    tick();
    const ops = [...el.querySelectorAll<HTMLButtonElement>("button.operator")];
    expect(ops.map((o) => o.querySelector("code")?.textContent).join()).toContain("file:,OR ,-");
    ops[1].click();
    expect(setQuery).toHaveBeenCalledWith("quick path:");
  });

  it("creates the mind map of the query, and offers none without a query (#1234)", () => {
    const { el, fixture, query, openMindMap } = render("ready", []);
    const button = el.querySelector<HTMLButtonElement>("button.mind-map")!;
    query.set(" tag:#work ");
    fixture.detectChanges();
    button.click();
    expect(openMindMap).toHaveBeenCalledWith({ query: "tag:#work" });
    query.set("  ");
    fixture.detectChanges();
    expect(button.disabled).toBe(true);
  });

  it("bookmarks the search with the star", () => {
    const { el, bookmarkSearch } = render("ready", []);
    el.querySelector<HTMLButtonElement>("button.bookmark")!.click();
    expect(bookmarkSearch).toHaveBeenCalled();
  });

  it("forwards typing to the search", () => {
    const { el, setQuery } = render("ready", []);
    const input = el.querySelector("input")!;
    input.value = "tag:#x";
    input.dispatchEvent(new Event("input"));
    expect(setQuery).toHaveBeenCalledWith("tag:#x");
  });

  it("says so when nothing matches, while indexing and when the index failed", () => {
    expect(render("ready", []).el.textContent).toContain("No results");
    expect(render("loading", []).el.textContent).toContain("Indexing the vault");
    expect(render("error", []).el.textContent).toContain("not available");
  });

  it("shows the replace field and the diff of each replacement", () => {
    const replace = replaceMock(true, [
      {
        path: "a.md",
        count: 1,
        replacements: [{ index: 0, line: 3, before: "old", after: "new" }],
      },
    ]);
    const { el } = render("ready", [hit], replace);
    expect(el.querySelector("input.replacement")).not.toBeNull();
    expect(el.querySelector("del")?.textContent).toBe("old");
    expect(el.querySelector("ins")?.textContent).toBe("new");
    expect(el.querySelector("button.apply")?.textContent).toContain("Replace 1 in 1 note");
    expect(el.querySelector("button.snippet")).toBeNull();
    expect(replace.refresh).toHaveBeenCalledWith("quick");
  });

  it("excludes a note or a single match with its checkbox and applies with the button", () => {
    const replace = replaceMock(true, [
      {
        path: "a.md",
        count: 1,
        replacements: [{ index: 0, line: 3, before: "old", after: "new" }],
      },
    ]);
    const { el } = render("ready", [], replace);
    el.querySelector<HTMLInputElement>(".note-row input")!.click();
    expect(replace.toggleNote).toHaveBeenCalledWith("a.md");
    el.querySelector<HTMLInputElement>(".diff input")!.click();
    expect(replace.toggleMatch).toHaveBeenCalledWith("a.md", 0);
    el.querySelector<HTMLButtonElement>("button.apply")!.click();
    expect(replace.apply).toHaveBeenCalledWith("quick");
  });

  it("types the replacement into the service and toggles the replace mode", () => {
    const replace = replaceMock(true);
    const { el } = render("ready", [], replace);
    const field = el.querySelector<HTMLInputElement>("input.replacement")!;
    field.value = "x";
    field.dispatchEvent(new Event("input"));
    expect(replace.replacement()).toBe("x");
    el.querySelector<HTMLButtonElement>("button.toggle-replace")!.click();
    expect(replace.toggle).toHaveBeenCalled();
  });

  describe("over a workspace (#117)", () => {
    const roots = [
      { path: "/vault", name: "Notes" },
      { path: "/wiki", name: "Wiki" },
    ];
    const wikiHit: SearchHit = { ...hit, root: "Wiki", rootPath: "/wiki" };

    it("shows the root of each result and opens the note in that root", () => {
      const { el, open } = render("ready", [wikiHit], replaceMock(false), roots);
      expect(el.querySelector("button.note .root")?.textContent).toBe("Wiki");
      el.querySelector<HTMLButtonElement>("button.snippet")!.click();
      expect(open).toHaveBeenLastCalledWith("/wiki/work/b.md", { line: 4 });
    });

    it("keeps two notes with the same path of different roots apart", () => {
      const other: SearchHit = { ...hit, root: "Notes", rootPath: "/vault" };
      const { el } = render("ready", [wikiHit, other], replaceMock(false), roots);
      expect(el.querySelectorAll("button.note").length).toBe(2);
      el.querySelector<HTMLButtonElement>("button.fold")!.click();
      tick();
      expect(el.querySelectorAll("button.snippet").length).toBe(2);
    });

    it("offers the root: operator only while the workspace has several folders", () => {
      const withRoots = render("ready", [hit], replaceMock(false), roots);
      withRoots.el.querySelector<HTMLButtonElement>("button.help")!.click();
      tick();
      expect(
        [...withRoots.el.querySelectorAll(".operator code")].map((c) => c.textContent),
      ).toContain("root:");
      const single = render("ready", [hit]);
      single.el.querySelector<HTMLButtonElement>("button.help")!.click();
      tick();
      expect(
        [...single.el.querySelectorAll(".operator code")].map((c) => c.textContent),
      ).not.toContain("root:");
      expect(single.el.querySelector("button.note .root")).toBeNull();
    });
  });
});

describe("SearchComponent: saved searches", () => {
  const entries: SavedSearch[] = [
    { name: "Open", query: "tag:#open" },
    { name: "Work", query: 'path:work/ "a b"' },
  ];
  const withQuery = (text: string, saved = entries, state: SearchState = "idle", replace = false) =>
    render(state, [], replaceMock(replace), null, null, text, saved);
  const rows = (el: HTMLElement) => [
    ...el.querySelectorAll<HTMLButtonElement>(".saved button[hx-list-row]"),
  ];
  const nameField = (el: HTMLElement) => el.querySelector<HTMLInputElement>(".save-name input");

  function openName(view: ReturnType<typeof withQuery>): HTMLInputElement {
    view.el.querySelector<HTMLButtonElement>(".save-search")!.click();
    view.fixture.detectChanges();
    tick();
    return nameField(view.el)!;
  }

  function press(field: HTMLInputElement, key: string): KeyboardEvent {
    const event = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true });
    field.dispatchEvent(event);
    return event;
  }

  it("lists them while the field is empty, also with the replace form", () => {
    for (const replace of [false, true]) {
      const { el } = withQuery("", entries, "idle", replace);
      expect(rows(el).map((r) => r.textContent?.trim())).toEqual(["Open", "Work"]);
      expect(el.querySelector("h2")?.textContent).toBe("Saved searches");
    }
  });

  it("lists nothing with a query or without saved searches", () => {
    expect(withQuery("x", entries, "ready").el.querySelector(".saved, h2")).toBeNull();
    expect(withQuery("", []).el.querySelector(".saved, h2")).toBeNull();
  });

  it("gives a row no tooltip but the full name of one that is cut off", () => {
    const { fixture, el } = withQuery("");
    expect(rows(el).some((r) => r.hasAttribute("title"))).toBe(false);
    const tooltips = fixture.debugElement
      .queryAll(By.css(".saved .hx-list-row-label"))
      .map((label) => label.injector.get(HxTooltip));
    expect(tooltips.map((t) => t.text())).toEqual(["Open", "Work"]);
    expect(tooltips.every((t) => t.whenTruncated())).toBe(true);
  });

  it("runs the clicked one", () => {
    const { el, saved } = withQuery("");
    rows(el)[1].click();
    expect(saved.run).toHaveBeenCalledWith(entries[1]);
  });

  it("disables the button while the field is empty", () => {
    const disabled = (text: string) =>
      withQuery(text).el.querySelector<HTMLButtonElement>(".save-search")!.disabled;
    expect(disabled(" ")).toBe(true);
    expect(disabled("x")).toBe(false);
  });

  it("names the button with a tooltip and hides its icon from a screen reader", () => {
    const { fixture, el } = withQuery("x");
    const button = el.querySelector(".save-search")!;
    const tooltip = fixture.debugElement.query(By.css(".save-search")).injector.get(HxTooltip);
    expect(tooltip.text()).toBe("Save search");
    expect(button.getAttribute("aria-label")).toBe("Save search");
    expect(button.hasAttribute("title")).toBe(false);
    expect(button.querySelector(".hx-button-icon")!.getAttribute("aria-hidden")).toBe("true");
  });

  it("opens the name field with the query; Enter saves", () => {
    const view = withQuery("tag:#x y", entries, "ready");
    expect(nameField(view.el)).toBeNull();
    const field = openName(view);
    expect(field.value).toBe("tag:#x y");
    field.value = "Mine";
    press(field, "Enter");
    view.fixture.detectChanges();
    expect(view.saved.save).toHaveBeenCalledExactlyOnceWith("Mine", "tag:#x y");
    expect(nameField(view.el)).toBeNull();
  });

  it("cancels with Escape, which goes no further", () => {
    const view = withQuery("x", entries, "ready");
    const outside = vi.fn();
    view.el.addEventListener("keydown", outside);
    press(openName(view), "Escape");
    view.fixture.detectChanges();
    expect(view.saved.save).not.toHaveBeenCalled();
    expect(outside).not.toHaveBeenCalled();
    expect(nameField(view.el)).toBeNull();
  });

  it("refuses an empty name", () => {
    const view = withQuery("x", entries, "ready");
    const field = openName(view);
    field.value = "  ";
    press(field, "Enter");
    view.fixture.detectChanges();
    tick();
    expect(view.saved.save).not.toHaveBeenCalled();
    expect(nameField(view.el)).not.toBeNull();
    expect(view.el.querySelector(".save-name")?.textContent).toContain("Enter a name.");
  });

  it("closes the name field when the search is cleared", () => {
    const view = withQuery("x", entries, "ready");
    openName(view);
    const input = view.el.querySelector<HTMLInputElement>(".query")!;
    input.value = "";
    input.dispatchEvent(new Event("input"));
    view.fixture.detectChanges();
    expect(view.saved.naming()).toBe(false);
    expect(nameField(view.el)).toBeNull();
  });
});

describe("SearchComponent: menu of a saved search", () => {
  const entries: SavedSearch[] = [
    { name: "Open", query: "tag:#open" },
    { name: "Work", query: "path:work/" },
  ];

  function view() {
    const rendered = render("idle", [], replaceMock(false), null, null, "", entries);
    document.body.append(rendered.el);
    tick();
    return rendered;
  }
  type View = ReturnType<typeof view>;

  const rows = (el: HTMLElement) => [
    ...el.querySelectorAll<HTMLButtonElement>(".saved button[hx-list-row]"),
  ];
  const field = (el: HTMLElement) => el.querySelector<HTMLInputElement>(".rename input");
  const toasts = () => TestBed.inject(HxMessageService).messages();

  async function settle(v: View): Promise<void> {
    await new Promise((done) => setTimeout(done));
    v.fixture.detectChanges();
    tick();
  }

  function press(target: HTMLElement, key: string, init: KeyboardEventInit = {}): KeyboardEvent {
    const event = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...init });
    target.dispatchEvent(event);
    return event;
  }

  async function rename(v: View, index = 0): Promise<HTMLInputElement> {
    press(rows(v.el)[index], "F2");
    await settle(v);
    return field(v.el)!;
  }

  function choose(v: View, label: string): void {
    const menu = v.fixture.debugElement.query(By.directive(HxMenu)).componentInstance as HxMenu;
    expect(menu.model().map((i) => i.label)).toEqual(["Rename", "Delete"]);
    menu.model().find((i) => i.label === label)!.command!({} as never);
  }

  it("opens from the … button and by a right click", async () => {
    const v = view();
    const menu = v.fixture.debugElement.query(By.directive(HxMenu)).componentInstance as HxMenu;
    const showAt = vi.spyOn(menu, "showAt").mockImplementation(() => undefined);

    const more = v.el.querySelectorAll<HTMLButtonElement>(".saved .more")[1];
    expect(more.getAttribute("aria-label")).toBe("Saved search actions");
    more.click();
    expect(showAt).toHaveBeenLastCalledWith(expect.anything(), more);
    choose(v, "Rename");
    await settle(v);
    expect(field(v.el)!.value).toBe("Work");
    press(field(v.el)!, "Escape");
    await settle(v);

    const event = new MouseEvent("contextmenu", { bubbles: true, cancelable: true });
    rows(v.el)[0].dispatchEvent(event);
    expect(event.defaultPrevented).toBe(true);
    expect(showAt).toHaveBeenLastCalledWith({ x: 0, y: 0 }, rows(v.el)[0]);
    choose(v, "Delete");
    await settle(v);
    expect(v.saved.remove).toHaveBeenCalledExactlyOnceWith("Open");
  });

  it("renames with Enter and focuses the row", async () => {
    const v = view();
    const input = await rename(v);
    expect(document.activeElement).toBe(input);
    input.value = " Zebra ";
    expect(press(input, "Enter").defaultPrevented).toBe(true);
    await settle(v);
    expect(v.saved.rename).toHaveBeenCalledExactlyOnceWith("Open", "Zebra");
    expect(field(v.el)).toBeNull();
    expect(document.activeElement).toBe(rows(v.el)[0]);
    expect(rows(v.el)[0].textContent?.trim()).toBe("Zebra");
  });

  it("renames when the field is left", async () => {
    const v = view();
    const input = await rename(v);
    input.value = "Mine";
    v.el.querySelector<HTMLInputElement>(".query")!.focus();
    await settle(v);
    expect(v.saved.rename).toHaveBeenCalledExactlyOnceWith("Open", "Mine");
    expect(document.activeElement).toBe(v.el.querySelector(".query"));
  });

  it("cancels with Escape, which goes no further", async () => {
    const v = view();
    const outside = vi.fn();
    const input = await rename(v, 1);
    v.el.addEventListener("keydown", outside);
    input.value = "Mine";
    press(input, "Escape");
    await settle(v);
    expect(outside).not.toHaveBeenCalled();
    expect(v.saved.rename).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(rows(v.el)[1]);
  });

  it("keeps the old name for an empty one", async () => {
    const v = view();
    const input = await rename(v);
    input.value = "  ";
    press(input, "Enter");
    await settle(v);
    expect(v.saved.rename).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(rows(v.el)[0]);
  });

  it("refuses a taken name with a message at the field", async () => {
    const v = view();
    v.saved.rename.mockResolvedValue("taken");
    const input = await rename(v);
    input.value = "Work";
    press(input, "Enter");
    await settle(v);
    expect(field(v.el)).toBe(input);
    expect(v.el.querySelector(".rename")?.textContent).toContain("Another search has this name.");
  });

  it("deletes with the Delete key, offers Undo and focuses the next row", async () => {
    const v = view();
    press(rows(v.el)[0], "Delete", { repeat: true });
    expect(v.saved.remove).not.toHaveBeenCalled();
    press(rows(v.el)[0], "Delete");
    await settle(v);
    expect(document.activeElement).toBe(rows(v.el)[0]);
    expect(rows(v.el).map((r) => r.textContent?.trim())).toEqual(["Work"]);
    expect(toasts().map((t) => t.summary)).toEqual(["Deleted “Open”"]);
    expect(toasts()[0].action!.label).toBe("Undo");
    toasts()[0].action!.run();
    expect(v.undo).toHaveBeenCalledOnce();
  });

  it("focuses the search field after the last row is deleted", async () => {
    const v = view();
    press(rows(v.el)[1], "Delete");
    await settle(v);
    expect(document.activeElement).toBe(v.el.querySelector(".query"));
  });

  it("offers no Undo when nothing was deleted", async () => {
    const v = view();
    v.saved.remove.mockResolvedValue(null);
    press(rows(v.el)[0], "Delete");
    await settle(v);
    expect(toasts()).toEqual([]);
  });
});
