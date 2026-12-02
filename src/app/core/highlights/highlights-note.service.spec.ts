// @vitest-environment jsdom
import "@angular/compiler";
import { signal } from "@angular/core";
import { TestBed } from "@angular/core/testing";
import { BrowserTestingModule, platformBrowserTesting } from "@angular/platform-browser/testing";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/plugin-dialog", () => ({ ask: vi.fn(), open: vi.fn() }));
vi.mock("@tauri-apps/plugin-opener", () => ({ revealItemInDir: vi.fn() }));

import type { Highlight } from "../file/backend";
import { backend } from "../file/backend";
import { splitFrontmatter } from "../markdown/frontmatter";
import { TabsService } from "../tabs/tabs.service";
import { VaultOpsService } from "../workspace/vault-ops.service";
import { WorkspaceService } from "../workspace/workspace.service";
import { HIGHLIGHTS_END, HIGHLIGHTS_START } from "./highlights-note";
import { HIGHLIGHTS_NOTE_MESSAGES, HighlightsNoteService } from "./highlights-note.service";
import { HighlightsService } from "./highlights.service";

const KEY = "v:Books/Emma.epub";
const source = { kind: "epub" as const, root: "v", path: "Books/Emma.epub", title: "Emma" };

function hl(id: string, cfi: string, quote: string, comment = ""): Highlight {
  return {
    id,
    kind: "epub",
    root: "v",
    path: "Books/Emma.epub",
    created: "2026-12-02T11:15:00+01:00",
    cfi,
    url: null,
    page: null,
    prefix: null,
    suffix: null,
    quote,
    comment,
  };
}

const early = hl("20261202T101500Z-00000a", "epubcfi(/6/4!/4/2,/1:0,/1:5)", "Early", "Note A");
const late = hl("20261201T090000Z-00000b", "epubcfi(/6/8!/4/2,/1:0,/1:9)", "Late");

describe("HighlightsNoteService (#826)", () => {
  /** The vault on disk: absolute path → text. */
  let files: Map<string, string>;
  /** The notes the index knows (vault-relative); null: the index sees the files as they are. */
  let indexed: string[] | null;
  let highlights: Highlight[];
  const workspace = { vaultRoot: signal<string | null>("/v"), reloadTree: vi.fn() };
  const vaultOps = { newNoteFolder: vi.fn() };
  type FakeTab = {
    id: number;
    doc: { path: () => string | null };
    view: () => null;
    editor: { handle: unknown };
  };
  let openTabs: FakeTab[];
  const tabs = {
    tabsOf: (path: string) => openTabs.filter((t) => t.doc.path() === path),
    panes: () => [{ id: 1, tabs: openTabs, activeId: 0 }],
    activate: vi.fn(),
    openInNewTab: vi.fn(),
    onExternalChange: vi.fn(),
  };
  let notes: HighlightsNoteService;
  let store: HighlightsService;

  beforeAll(() => {
    TestBed.initTestEnvironment(BrowserTestingModule, platformBrowserTesting());
  });

  beforeEach(() => {
    vi.restoreAllMocks();
    files = new Map();
    indexed = null;
    highlights = [late, early];
    openTabs = [];
    workspace.vaultRoot.set("/v");
    workspace.reloadTree = vi.fn().mockResolvedValue(undefined);
    vaultOps.newNoteFolder = vi.fn().mockResolvedValue("/v/Inbox");
    tabs.activate = vi.fn();
    tabs.openInNewTab = vi.fn().mockResolvedValue(undefined);
    tabs.onExternalChange = vi.fn().mockResolvedValue(undefined);
    vi.spyOn(backend, "listHighlights").mockImplementation(async () => highlights);
    vi.spyOn(backend, "notesByProperty").mockImplementation(async (key, value) =>
      [...files.keys()]
        .map((p) => p.slice("/v/".length))
        .filter((rel) => indexed === null || indexed.includes(rel))
        .map((rel) => ({ rel, data: splitFrontmatter(files.get(`/v/${rel}`)!).data }))
        .filter(
          ({ data }) =>
            typeof data[key] === "string" && data[key].toLowerCase() === value?.toLowerCase(),
        )
        .map(({ rel, data }) => ({ path: rel, title: rel, value: data[key] })),
    );
    vi.spyOn(backend, "readTextFile").mockImplementation(async (p) => {
      const text = files.get(p);
      if (text === undefined) throw `${p}: not found`;
      return text;
    });
    vi.spyOn(backend, "createDir").mockResolvedValue(undefined);
    vi.spyOn(backend, "listDir").mockImplementation(async (dir) =>
      [...files.keys()]
        .filter((p) => p.startsWith(`${dir}/`) && !p.slice(dir.length + 1).includes("/"))
        .map((p) => ({ name: p.slice(dir.length + 1) }) as never),
    );
    vi.spyOn(backend, "createFile").mockImplementation(async (p) => {
      if (files.has(p)) throw "already exists";
      files.set(p, "");
    });
    vi.spyOn(backend, "replaceTextFile").mockImplementation(async (p, expected, content) => {
      if (files.get(p) !== expected) throw `${p}: the note changed on disk; nothing was written`;
      files.set(p, content);
    });
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      providers: [
        { provide: WorkspaceService, useValue: workspace },
        { provide: VaultOpsService, useValue: vaultOps },
        { provide: TabsService, useValue: tabs },
      ],
    });
    notes = TestBed.inject(HighlightsNoteService);
    store = TestBed.inject(HighlightsService);
  });

  const run = () => notes.createNote(source);

  it("writes the note in the folder for new notes, in reading order, and opens it", async () => {
    expect(await run()).toBe("/v/Inbox/Emma highlights.md");
    const text = files.get("/v/Inbox/Emma highlights.md")!;
    expect(splitFrontmatter(text).data).toEqual({ type: "highlights", highlights_of: KEY });
    expect(text).toContain(
      [
        HIGHLIGHTS_START,
        "",
        "> Early",
        "",
        `[Open passage](../Books/Emma.epub#highlight=${early.id})`,
        "",
        "Note A",
        "",
        "> Late",
        "",
        `[Open passage](../Books/Emma.epub#highlight=${late.id})`,
        "",
        HIGHLIGHTS_END,
      ].join("\n"),
    );
    expect(workspace.reloadTree).toHaveBeenCalled();
    expect(tabs.openInNewTab).toHaveBeenCalledWith("/v/Inbox/Emma highlights.md");
  });

  it("numbers the name when it is taken by another note", async () => {
    files.set("/v/Inbox/Emma highlights.md", "my own note");
    expect(await run()).toBe("/v/Inbox/Emma highlights 1.md");
    expect(files.get("/v/Inbox/Emma highlights.md")).toBe("my own note");
  });

  it("creates no note without highlights", async () => {
    highlights = [];
    expect(await run()).toBeNull();
    expect(files.size).toBe(0);
    expect(store.notice()).toEqual({ text: HIGHLIGHTS_NOTE_MESSAGES.none, error: false });
    expect(tabs.openInNewTab).not.toHaveBeenCalled();
  });

  it("writes nothing when the highlights cannot be read", async () => {
    vi.mocked(backend.listHighlights).mockRejectedValue("disk gone");
    expect(await run()).toBeNull();
    expect(files.size).toBe(0);
    expect(store.notice()?.error).toBe(true);
  });

  it("updates the same note after a move; the text around the block stays byte for byte", async () => {
    await run();
    const created = files.get("/v/Inbox/Emma highlights.md")!;
    files.delete("/v/Inbox/Emma highlights.md");
    const mine = `${created.replace("---\n\n", "---\n\n# My reading\n\nIntro  \n")}\nAfter\r\n`;
    files.set("/v/Reading/Renamed.md", mine);
    const added = hl("20261203T090000Z-00000c", "epubcfi(/6/6!/4/2,/1:0,/1:4)", "Middle");
    highlights = [{ ...early, comment: "Changed" }, added];

    expect(await run()).toBe("/v/Reading/Renamed.md");
    const text = files.get("/v/Reading/Renamed.md")!;
    const start = text.indexOf(HIGHLIGHTS_START);
    const end = text.indexOf(HIGHLIGHTS_END) + HIGHLIGHTS_END.length;
    expect(text.slice(0, start)).toBe(mine.slice(0, mine.indexOf(HIGHLIGHTS_START)));
    expect(text.slice(end)).toBe(mine.slice(mine.indexOf(HIGHLIGHTS_END) + HIGHLIGHTS_END.length));
    const block = text.slice(start, end);
    expect(block).toContain("Changed");
    expect(block).not.toContain("Note A");
    expect(block).not.toContain("> Late");
    expect(block.indexOf("> Early")).toBeLessThan(block.indexOf("> Middle"));
    expect(block).toContain(`(../Books/Emma.epub#highlight=${added.id})`);
    expect([...files.keys()]).toEqual(["/v/Reading/Renamed.md"]);
  });

  it("finds the note written a moment ago before the index knows it", async () => {
    indexed = [];
    await run();
    highlights = [early];
    await run();
    expect([...files.keys()]).toEqual(["/v/Inbox/Emma highlights.md"]);
    expect(files.get("/v/Inbox/Emma highlights.md")).not.toContain("> Late");
  });

  it("ignores a note of the index whose property names another source", async () => {
    files.set("/v/Other.md", '---\ntype: highlights\nhighlights_of: "V:books/emma.epub"\n---\n');
    expect(await run()).toBe("/v/Inbox/Emma highlights.md");
    expect(files.get("/v/Other.md")).not.toContain(HIGHLIGHTS_START);
  });

  it("leaves the note unchanged when nothing changed", async () => {
    await run();
    vi.mocked(backend.replaceTextFile).mockClear();
    const before = files.get("/v/Inbox/Emma highlights.md");
    await run();
    expect(backend.replaceTextFile).not.toHaveBeenCalled();
    expect(files.get("/v/Inbox/Emma highlights.md")).toBe(before);
  });

  it("gives an existing note an empty block when no highlight is left", async () => {
    await run();
    highlights = [];
    expect(await run()).toBe("/v/Inbox/Emma highlights.md");
    expect(files.get("/v/Inbox/Emma highlights.md")).toContain(
      `${HIGHLIGHTS_START}\n${HIGHLIGHTS_END}`,
    );
  });

  it("appends a block and says so when a marker was deleted", async () => {
    await run();
    const path = "/v/Inbox/Emma highlights.md";
    const damaged = files.get(path)!.replace(HIGHLIGHTS_END, "My text");
    files.set(path, damaged);
    await run();
    expect(files.get(path)!.startsWith(damaged)).toBe(true);
    expect(files.get(path)!.endsWith(`${HIGHLIGHTS_END}\n`)).toBe(true);
    expect(store.notice()).toEqual({ text: HIGHLIGHTS_NOTE_MESSAGES.appended, error: false });
  });

  it("does not overwrite a note that changed on disk between read and write", async () => {
    await run();
    const path = "/v/Inbox/Emma highlights.md";
    highlights = [early];
    vi.mocked(backend.readTextFile).mockImplementation(async (p) => {
      const text = files.get(p)!;
      // Someone writes the note right after it was read.
      if (p === path) files.set(path, `${text}Written meanwhile\n`);
      return text;
    });
    vi.mocked(backend.readTextFile).mockImplementationOnce(async (p) => files.get(p)!);
    expect(await run()).toBeNull();
    expect(files.get(path)).toContain("Written meanwhile");
    expect(files.get(path)).toContain("> Late");
    expect(store.notice()?.text).toContain(HIGHLIGHTS_NOTE_MESSAGES.changed);
    expect(store.notice()?.error).toBe(true);
  });

  it("applies the change in an open editor, so its unsaved changes are kept", async () => {
    await run();
    const path = "/v/Inbox/Emma highlights.md";
    let editorText = `${files.get(path)!}Typed, not saved\n`;
    const handle = {
      blocked: () => false,
      holdsNote: () => true,
      flush: vi.fn(),
      editText: vi.fn(async (change: (text: string) => string) => {
        editorText = change(editorText);
        files.set(path, editorText);
      }),
    };
    openTabs = [{ id: 7, doc: { path: () => path }, view: () => null, editor: { handle } }];
    highlights = [early];
    expect(await run()).toBe(path);
    expect(handle.editText).toHaveBeenCalled();
    expect(editorText).toContain("Typed, not saved");
    expect(editorText).not.toContain("> Late");
    expect(tabs.activate).toHaveBeenCalledWith(1, 7);
  });

  it("writes nothing while the editor of the note waits for a choice about a change on disk", async () => {
    await run();
    const path = "/v/Inbox/Emma highlights.md";
    const before = files.get(path);
    const handle = { blocked: () => true, editText: vi.fn(), flush: vi.fn() };
    openTabs = [{ id: 7, doc: { path: () => path }, view: () => null, editor: { handle } }];
    highlights = [early];
    expect(await run()).toBeNull();
    expect(handle.editText).not.toHaveBeenCalled();
    expect(files.get(path)).toBe(before);
    expect(store.notice()).toEqual({ text: HIGHLIGHTS_NOTE_MESSAGES.blocked, error: false });
  });

  it("lists the highlights of a PDF by page and by the place the reader gives (#829)", async () => {
    const pdf = (id: string, page: number, quote: string): Highlight => ({
      ...early,
      id,
      kind: "pdf",
      cfi: null,
      path: "Papers/doc.pdf",
      page,
      quote,
      comment: "",
    });
    const first = pdf("20261203T000000Z-00000a", 1, "First");
    const second = pdf("20261201T000000Z-00000b", 1, "Second");
    const next = pdf("20261202T000000Z-00000c", 2, "Next");
    highlights = [next, second, first, early];
    const positions = vi.fn(
      async () =>
        new Map([
          [first.id, 0],
          [second.id, 10],
        ]),
    );
    const path = await notes.createNote({
      kind: "pdf",
      root: "v",
      path: "Papers/doc.pdf",
      title: "doc.pdf",
      positions,
    });

    expect(positions).toHaveBeenCalledWith([next, second, first]);
    const text = files.get(path!)!;
    const quotes = [...text.matchAll(/^> (.*)$/gmu)].map((m) => m[1]);
    expect(quotes).toEqual(["First", "Second", "Next"]);
    expect(text).toContain(`[Open passage](../Papers/doc.pdf#highlight=${first.id})`);
  });

  it("links a book of another root with a wikilink", async () => {
    highlights = [{ ...early, root: "Library" }];
    await notes.createNote({ ...source, root: "Library" });
    expect(files.get("/v/Inbox/Emma highlights.md")).toContain(
      `[[Library:Books/Emma.epub#highlight=${early.id}]]`,
    );
  });

  it("links the highlights of a moved link note at the path the note has now (#827)", async () => {
    highlights = [
      { ...early, kind: "link", cfi: null, url: "https://example.com/a", path: "Old/Article.md" },
    ];
    await notes.createNote({
      kind: "link",
      root: "v",
      path: "Links/Article.md",
      title: "Article",
      url: "https://example.com/a",
    });
    expect(backend.listHighlights).toHaveBeenCalledWith(
      "v",
      "Links/Article.md",
      "https://example.com/a",
    );
    expect(files.get("/v/Inbox/Article highlights.md")).toContain(
      `[Open passage](../Links/Article.md#highlight=${early.id})`,
    );
  });

  it("needs a vault", async () => {
    workspace.vaultRoot.set(null);
    expect(await run()).toBeNull();
    expect(store.notice()).toEqual({ text: HIGHLIGHTS_NOTE_MESSAGES.noVault, error: false });
  });
});
