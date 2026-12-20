// @vitest-environment jsdom
import "@angular/compiler";
import { Input, ViewChild, signal } from "@angular/core";
import { TestBed } from "@angular/core/testing";
import { BrowserTestingModule, platformBrowserTesting } from "@angular/platform-browser/testing";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(),
  convertFileSrc: (path: string) => `asset://${path}`,
}));
vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn() }));
vi.mock("@tauri-apps/plugin-dialog", () => ({ open: vi.fn(), save: vi.fn() }));
vi.mock("@tauri-apps/plugin-opener", () => ({
  openPath: vi.fn(),
  openUrl: vi.fn(),
  revealItemInDir: vi.fn(),
}));

import { invoke } from "@tauri-apps/api/core";
import type { Highlight, NewHighlight } from "../../core/file/backend";
import { DocumentService } from "../../core/file/document.service";
import { FoldStateService } from "../../core/fold/fold-state.service";
import { HighlightsNoteService } from "../../core/highlights/highlights-note.service";
import { HighlightsService } from "../../core/highlights/highlights.service";
import { SearchService } from "../../core/index/search.service";
import { MarkdownService } from "../../core/markdown/markdown.service";
import { OutlineService } from "../../core/outline/outline.service";
import { LinkPreviewService } from "../../core/preview/link-preview.service";
import { SettingsService } from "../../core/settings/settings.service";
import { ShellService } from "../../core/shell/shell.service";
import { TabsService } from "../../core/tabs/tabs.service";
import { VaultOpsService } from "../../core/workspace/vault-ops.service";
import { WorkspaceService } from "../../core/workspace/workspace.service";
import { WorkspacesService } from "../../core/workspace/workspaces.service";
import { LINK_HIGHLIGHT_MESSAGES } from "./link-highlights";
import { ViewerComponent } from "./viewer.component";

const invokeMock = vi.mocked(invoke);

// The specs compile with JIT, which does not register signal inputs and queries.
Input({ isSignal: true } as Input)(ViewerComponent.prototype, "html");
Input({ isSignal: true } as Input)(ViewerComponent.prototype, "dark");
ViewChild("content", { isSignal: true } as ViewChild)(ViewerComponent.prototype, "content");

const PATH = "/vault/Links/Example Article.md";

const NOTE = [
  "---",
  "type: link",
  "url: https://example.com/a",
  "title: Example Article",
  "---",
  "",
  "> A short article about the cat.",
  "",
  "## Notes",
  "",
  "The cat sat in my notes.",
  "",
  "## Archive",
  "",
  "# Keeping notes",
  "",
  "The cat sat on the **mat and** read a [long article](https://example.com/b) today.",
  "",
  "- [ ] A task about the cat sat",
  "",
  "Then the cat sat on the sofa.",
  "",
].join("\n");

let stored: Highlight[] = [];
let nextId = 0;

function highlight(fields: Partial<Highlight> & { quote: string }): Highlight {
  return {
    id: `20261202T10150${nextId}Z-00000${nextId++}`,
    kind: "link",
    root: "vault",
    path: "Links/Example Article.md",
    created: "2026-12-02T11:15:00+01:00",
    cfi: null,
    url: "https://example.com/a",
    page: null,
    prefix: "",
    suffix: "",
    comment: "",
    ...fields,
  };
}

/** The highlight store in memory. */
function fakeBackend(): void {
  invokeMock.mockImplementation(async (command: string, args?: unknown) => {
    const a = args as Record<string, unknown>;
    switch (command) {
      case "highlight_list":
        return stored.filter((h) => h.path === a["path"] || (a["url"] && h.url === a["url"]));
      case "highlight_add": {
        const added = highlight(a["highlight"] as NewHighlight);
        stored.push(added);
        return added;
      }
      case "highlight_set_comment": {
        const h = stored.find((s) => s.id === a["id"])!;
        h.comment = a["comment"] as string;
        return { ...h };
      }
      case "highlight_remove":
        stored = stored.filter((h) => h.id !== a["id"]);
        return undefined;
      default:
        return undefined;
    }
  });
}

function render(text = NOTE, path = PATH) {
  const doc = {
    path: signal<string | null>(path),
    content: signal(text),
    wikiRoot: signal(null),
    pendingAnchor: signal<string | null>(null),
    pendingLine: signal<number | null>(null),
  };
  const notes = { createNote: vi.fn(async () => null) };
  TestBed.resetTestingModule();
  TestBed.configureTestingModule({
    providers: [
      { provide: DocumentService, useValue: doc },
      {
        provide: TabsService,
        useValue: { notice: signal(null), openPreview: vi.fn(), activePdf: signal(null) },
      },
      {
        provide: WorkspaceService,
        useValue: {
          vaultRoot: signal("/vault"),
          vaultFiles: signal(["Links/Example Article.md"]),
          extraRoots: signal([]),
        },
      },
      {
        provide: SettingsService,
        useValue: { math: signal(false), zoom: signal(100), previewTabs: signal(true) },
      },
      { provide: OutlineService, useValue: { topLine: signal(null) } },
      { provide: FoldStateService, useValue: { peek: () => [], set: () => undefined } },
      { provide: HighlightsNoteService, useValue: notes },
      { provide: LinkPreviewService, useValue: { close: () => undefined } },
      { provide: ShellService, useValue: {} },
      { provide: SearchService, useValue: {} },
      { provide: VaultOpsService, useValue: {} },
      { provide: WorkspacesService, useValue: {} },
    ],
  });
  TestBed.overrideComponent(ViewerComponent, {
    set: {
      imports: [],
      templateUrl: undefined,
      styleUrl: undefined,
      template: `<article #content class="markdown-body" (contextmenu)="onContextMenu($event)"></article>`,
    },
  });
  const markdown = TestBed.inject(MarkdownService);
  const html = (source: string) =>
    markdown.renderNote(source, {
      filePath: doc.path(),
      wikiRoot: null,
      math: false,
      vaultFiles: [],
      vaultRoot: "/vault",
      bases: false,
    }).body;
  const fixture = TestBed.createComponent(ViewerComponent);
  fixture.componentRef.setInput("html", html(text));
  const el = fixture.nativeElement as HTMLElement;
  const settle = async () => {
    for (let i = 0; i < 6; i++) {
      fixture.detectChanges();
      await new Promise((resolve) => setTimeout(resolve));
    }
    fixture.detectChanges();
  };
  /** Shows another text of the note, as a live reload does. */
  const reload = (source: string) => {
    doc.content.set(source);
    fixture.componentRef.setInput("html", html(source));
  };
  const marks = () => [...el.querySelectorAll<HTMLElement>("mark.nixe-highlight")];
  const store = TestBed.inject(HighlightsService);
  const viewer = fixture.componentInstance;
  return { el, fixture, doc, notes, settle, reload, marks, store, viewer, html };
}

/** Selects the text from `from` to the end of `to` (each the first text node that holds it). */
function select(el: HTMLElement, from: string, to = from, toOccurrence = 0): void {
  const nodes: Text[] = [];
  const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
  for (let n = walker.nextNode(); n; n = walker.nextNode()) nodes.push(n as Text);
  const start = nodes.find((n) => n.data.includes(from))!;
  const ends = nodes.filter((n) => n.data.includes(to));
  const end = ends[toOccurrence]!;
  const range = document.createRange();
  range.setStart(start, start.data.indexOf(from));
  range.setEnd(end, end.data.indexOf(to) + to.length);
  const selection = document.getSelection()!;
  selection.removeAllRanges();
  selection.addRange(range);
}

/** Selects the `occurrence`-th place of `text` inside one text node of the archive. */
function selectNth(el: HTMLElement, text: string, occurrence: number): void {
  const nodes: Text[] = [];
  const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
  for (let n = walker.nextNode(); n; n = walker.nextNode()) nodes.push(n as Text);
  let seen = 0;
  for (const node of nodes) {
    for (let at = node.data.indexOf(text); at >= 0; at = node.data.indexOf(text, at + 1)) {
      if (seen++ !== occurrence) continue;
      const range = document.createRange();
      range.setStart(node, at);
      range.setEnd(node, at + text.length);
      document.getSelection()!.removeAllRanges();
      document.getSelection()!.addRange(range);
      return;
    }
  }
  throw new Error(`no ${occurrence}. ${text}`);
}

const written = () =>
  invokeMock.mock.calls.filter(([c]) =>
    ["write_text_file", "replace_text_file", "create_file"].includes(c),
  );

describe("ViewerComponent link highlights (#827)", () => {
  beforeAll(() => {
    TestBed.initTestEnvironment(BrowserTestingModule, platformBrowserTesting());
    Element.prototype.scrollIntoView ??= () => undefined;
    (globalThis as { CSS?: unknown }).CSS ??= { escape: (s: string) => s };
  });
  beforeEach(() => {
    invokeMock.mockReset();
    stored = [];
    nextId = 0;
    fakeBackend();
    document.getSelection()?.removeAllRanges();
  });

  it("loads the highlights of the link note by its root, path and URL and draws them across bold text, links and paragraphs", async () => {
    stored.push(
      highlight({
        quote: "mat and read a long article today.\nA task",
        prefix: "The cat sat on the ",
        suffix: " about the cat sat",
      }),
    );
    const view = render();
    await view.settle();

    expect(invokeMock).toHaveBeenCalledWith("highlight_list", {
      root: "vault",
      path: "Links/Example Article.md",
      url: "https://example.com/a",
    });
    const marks = view.marks();
    expect(marks.map((m) => m.textContent).join("|")).toBe(
      "mat and| read a |long article| today.|A task",
    );
    // The link and the task box still work: the mark sits inside the link, the box is untouched.
    expect(view.el.querySelector("a mark.nixe-highlight")).not.toBeNull();
    expect(view.el.querySelector("strong mark.nixe-highlight")).not.toBeNull();
    expect(view.el.querySelector("input.task-list-item-checkbox")).not.toBeNull();
    expect(written()).toEqual([]);
  });

  it("finds the highlight of a moved note by its URL", async () => {
    stored.push(highlight({ quote: "sofa", path: "Old/Example Article.md" }));
    const view = render(NOTE, "/vault/Reading/Example Article.md");
    await view.settle();

    expect(invokeMock).toHaveBeenCalledWith("highlight_list", {
      root: "vault",
      path: "Reading/Example Article.md",
      url: "https://example.com/a",
    });
    expect(view.marks().map((m) => m.textContent)).toEqual(["sofa"]);
  });

  it("marks the occurrence of a repeated quote that its prefix and suffix name", async () => {
    stored.push(highlight({ quote: "cat sat", prefix: "Then the ", suffix: " on the sofa." }));
    const view = render();
    await view.settle();

    const [mark] = view.marks();
    expect(view.marks()).toHaveLength(1);
    expect(mark!.closest("p")!.textContent).toBe("Then the cat sat on the sofa.");
  });

  it("marks nothing for a quote that is no longer in the text, and keeps the file and the highlight", async () => {
    stored.push(highlight({ quote: "a quote of an older text" }));
    const view = render();
    await view.settle();

    expect(view.marks()).toEqual([]);
    expect(stored).toHaveLength(1);
    expect(invokeMock).not.toHaveBeenCalledWith("highlight_remove", expect.anything());
    expect(written()).toEqual([]);
  });

  it("never marks the text above ## Archive", async () => {
    stored.push(highlight({ quote: "The cat sat" }));
    const view = render();
    await view.settle();

    expect(view.marks()).toHaveLength(1);
    expect(view.marks()[0]!.closest("p")!.textContent).toContain("on the mat");
  });

  it("draws again after a re-render, never twice", async () => {
    stored.push(highlight({ quote: "sofa" }));
    const view = render();
    await view.settle();
    expect(view.marks()).toHaveLength(1);

    view.fixture.componentRef.setInput("dark", true);
    await view.settle();
    expect(view.marks()).toHaveLength(1);

    view.reload(NOTE.replace("Then the", "And then the"));
    await view.settle();
    expect(view.marks().map((m) => m.textContent)).toEqual(["sofa"]);
  });

  it("highlights the selection with its quote, prefix and suffix and draws it", async () => {
    const view = render();
    await view.settle();
    selectNth(view.el, "cat sat", 3);

    await view.viewer.linkHighlights.highlightSelection(false);
    await view.settle();

    expect(stored).toHaveLength(1);
    expect(stored[0]).toMatchObject({
      kind: "link",
      root: "vault",
      path: "Links/Example Article.md",
      url: "https://example.com/a",
      quote: "cat sat",
      prefix: "task about the cat sat\nThen the ",
      suffix: " on the sofa.",
    });
    expect(view.marks()).toHaveLength(1);
    expect(view.marks()[0]!.closest("p")!.textContent).toBe("Then the cat sat on the sofa.");
    expect(written()).toEqual([]);

    // Reopened: the same occurrence again.
    const again = render();
    await again.settle();
    expect(again.marks()[0]!.closest("p")!.textContent).toBe("Then the cat sat on the sofa.");
  });

  it("highlights a selection across paragraphs with a comment; Cancel writes nothing", async () => {
    const view = render();
    await view.settle();
    select(view.el, "today.", "Then the");
    const cancelled = view.viewer.linkHighlights.highlightSelection(true);
    view.store.commentRequest()!.resolve(null);
    await cancelled;
    expect(stored).toEqual([]);

    select(view.el, "today.", "Then the");
    const run = view.viewer.linkHighlights.highlightSelection(true);
    view.store.commentRequest()!.resolve("Good bit");
    await run;
    await view.settle();
    expect(stored[0]).toMatchObject({
      quote: "today.\nA task about the cat sat\nThen the",
      comment: "Good bit",
    });
    expect(view.marks().map((m) => m.textContent)).toEqual([
      "today.",
      "A task about the cat sat",
      "Then the",
    ]);
  });

  it("says why nothing is written without a selection or outside ## Archive", async () => {
    const view = render();
    await view.settle();

    await view.viewer.linkHighlights.highlightSelection(false);
    expect(view.store.notice()?.text).toBe(LINK_HIGHLIGHT_MESSAGES.noSelection);

    select(view.el, "in my notes");
    await view.viewer.linkHighlights.highlightSelection(false);
    expect(view.store.notice()?.text).toBe(LINK_HIGHLIGHT_MESSAGES.outsideArchive);

    select(view.el, "in my notes", "Keeping");
    await view.viewer.linkHighlights.highlightSelection(false);
    expect(view.store.notice()?.text).toBe(LINK_HIGHLIGHT_MESSAGES.outsideArchive);
    expect(stored).toEqual([]);
  });

  it("is not active for a note that is no link note", async () => {
    const view = render("# Plain\n\n## Archive\n\ntext\n", "/vault/Plain.md");
    await view.settle();
    expect(view.viewer.linkHighlights.active()).toBe(false);
    select(view.el, "text");
    await view.viewer.linkHighlights.highlightSelection(false);
    expect(view.store.notice()?.text).toBe(LINK_HIGHLIGHT_MESSAGES.notLinkNote);
    expect(invokeMock).not.toHaveBeenCalledWith("highlight_list", expect.anything());
  });

  it("edits the comment of and removes the highlight the selection overlaps", async () => {
    stored.push(highlight({ quote: "sofa", comment: "old" }));
    const view = render();
    await view.settle();

    select(view.el, "Keeping");
    await view.viewer.linkHighlights.removeHighlight();
    expect(view.store.notice()?.text).toBe(LINK_HIGHLIGHT_MESSAGES.noHighlight);

    select(view.el, "Then the cat", "sofa");
    const editing = view.viewer.linkHighlights.editHighlightComment();
    expect(view.store.commentRequest()?.comment).toBe("old");
    view.store.commentRequest()!.resolve("new");
    await editing;
    expect(stored[0]!.comment).toBe("new");

    select(view.el, "Then the cat", "sofa");
    await view.viewer.linkHighlights.removeHighlight();
    expect(stored).toEqual([]);
    expect(view.marks()).toEqual([]);

    // Undo stores it again and draws it.
    view.store.notice()!.undo!();
    await view.settle();
    expect(stored).toHaveLength(1);
    expect(view.marks().map((m) => m.textContent)).toEqual(["sofa"]);
  });

  it("offers the entries of a selection and of a highlight in the context menu", async () => {
    stored.push(highlight({ quote: "sofa", comment: "A comment" }));
    const view = render();
    await view.settle();
    const menu = (target: Element) => view.viewer.linkHighlights.contextMenu(target);

    const labels = (items: ReturnType<typeof menu>) =>
      items?.map((i) => (i.separator ? "---" : i.label));
    expect(menu(view.marks()[0]!)).not.toBeNull();
    expect(labels(menu(view.marks()[0]!))).toEqual([
      "A comment",
      "Edit comment",
      "Remove highlight",
    ]);

    select(view.el, "Keeping");
    expect(labels(menu(view.el.querySelector("h1")!))).toEqual([
      "Highlight",
      "Highlight with comment",
    ]);

    select(view.el, "Then the cat", "sofa");
    expect(labels(menu(view.el))).toEqual([
      "Highlight",
      "Highlight with comment",
      "---",
      "A comment",
      "Edit comment",
      "Remove highlight",
    ]);

    // Nothing selected and no highlight: the menu of the engine.
    document.getSelection()!.removeAllRanges();
    expect(menu(view.el.querySelector("h1")!)).toBeNull();

    // The right click opens it and keeps the engine's menu away.
    const event = new MouseEvent("contextmenu", { bubbles: true, cancelable: true });
    view.marks()[0]!.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(true);
    const plain = new MouseEvent("contextmenu", { bubbles: true, cancelable: true });
    view.el.querySelector("h1")!.dispatchEvent(plain);
    expect(plain.defaultPrevented).toBe(false);

    // Remove from the menu.
    menu(view.marks()[0]!)!.find((i) => i.label === "Remove highlight")!.command!({} as never);
    await view.settle();
    expect(stored).toEqual([]);
    expect(view.marks()).toEqual([]);
  });

  it("writes the note of the highlights with the link as its source", async () => {
    const view = render();
    await view.settle();
    await view.viewer.linkHighlights.createNoteFromHighlights();
    expect(view.notes.createNote).toHaveBeenCalledWith({
      kind: "link",
      root: "vault",
      path: "Links/Example Article.md",
      url: "https://example.com/a",
      title: "Example Article",
    });
  });

  it("scrolls to the passage of a passage link and consumes it", async () => {
    const h = highlight({ quote: "sofa" });
    stored.push(h);
    const scrolled = vi.spyOn(Element.prototype, "scrollIntoView");
    const view = render();
    view.doc.pendingAnchor.set(`highlight=${h.id}`);
    await view.settle();

    expect(scrolled.mock.contexts.some((el) => (el as Element).textContent === "sofa")).toBe(true);
    expect(view.doc.pendingAnchor()).toBeNull();
    scrolled.mockRestore();
  });

  it("says so when the passage of a passage link is not found", async () => {
    const h = highlight({ quote: "a passage that changed" });
    stored.push(h);
    const view = render();
    view.doc.pendingAnchor.set(`highlight=${h.id}`);
    await view.settle();
    expect(view.doc.pendingAnchor()).toBeNull();
    expect(view.store.notice()?.text).toBe(LINK_HIGHLIGHT_MESSAGES.notFound);

    const other = render();
    other.doc.pendingAnchor.set("highlight=20261202T101500Z-ffffff");
    await other.settle();
    expect(other.doc.pendingAnchor()).toBeNull();
    expect(other.store.notice()?.text).toBe(LINK_HIGHLIGHT_MESSAGES.gone);

    // A passage link into the note that is shown already.
    other.store.notice.set(null);
    other.doc.pendingAnchor.set("highlight=20261202T101500Z-eeeeee");
    await other.settle();
    expect(other.doc.pendingAnchor()).toBeNull();
    expect(other.store.notice()?.text).toBe(LINK_HIGHLIGHT_MESSAGES.gone);
  });
});
