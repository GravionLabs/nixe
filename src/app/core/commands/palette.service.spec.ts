// @vitest-environment jsdom
import "@angular/compiler";
import { signal } from "@angular/core";
import { TestBed } from "@angular/core/testing";
import { BrowserTestingModule, platformBrowserTesting } from "@angular/platform-browser/testing";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));

import { EditorService } from "../editor/editor.service";
import { backend } from "../file/backend";
import { DocumentService } from "../file/document.service";
import { SearchService } from "../index/search.service";
import { OutlineService } from "../outline/outline.service";
import { ShellService } from "../shell/shell.service";
import { SwitcherService } from "../switcher/switcher.service";
import { ReaderTabsService } from "../links/reader-tabs.service";
import { TabsService } from "../tabs/tabs.service";
import { TemplateService } from "../templates/template.service";
import { RecentPickerService } from "../workspace/recent-picker.service";
import { VaultOpsService } from "../workspace/vault-ops.service";
import { NewLinkService } from "../links/new-link.service";
import { LinkPasteService } from "../links/link-paste.service";
import { WorkspaceService } from "../workspace/workspace.service";
import { CommandRegistry } from "./command-registry";
import { HxPaletteRegistry } from "@gravionlabs/helix-app";
import { PaletteService } from "./palette.service";
import { parseQuery, resultsText } from "./palette-modes";
import { paletteDriver } from "./palette.testing";

const tick = () => new Promise((r) => setTimeout(r));

describe("parseQuery", () => {
  it("picks the mode by the first character", () => {
    expect(parseQuery("foo")).toEqual({ mode: "notes", text: "foo" });
    expect(parseQuery(">run")).toEqual({ mode: "commands", text: "run" });
    expect(parseQuery("@ intro")).toEqual({ mode: "headings", text: "intro" });
    expect(parseQuery("#todo")).toEqual({ mode: "tags", text: "todo" });
    expect(parseQuery("/daily")).toEqual({ mode: "templates", text: "daily" });
    expect(parseQuery("~")).toEqual({ mode: "vaults", text: "" });
    expect(parseQuery("")).toEqual({ mode: "notes", text: "" });
  });
});

describe("PaletteService", () => {
  let registry: CommandRegistry;
  let palette: PaletteService;
  const docOpen = vi.fn();
  const newTab = vi.fn();
  const openReader = vi.fn();
  const scrollToLine = vi.fn();
  const insert = vi.fn();
  const choose = vi.fn();
  const pendingLine = signal<number | null>(null);
  const searchQuery = vi.fn();
  const searchRemember = vi.fn();
  const show = vi.fn();
  const headings = signal([
    { level: 1, text: "Intro", line: 1 },
    { level: 2, text: "Details", line: 5 },
  ]);
  const search = vi.fn();
  const templateList = vi.fn();
  const vaults = signal(["/a", "/b"]);
  const vaultRoot = signal<string | null>("/v");
  const paste = vi.fn();
  const openCollection = vi.fn();
  let driver: ReturnType<typeof paletteDriver>;
  const type = (text: string) => driver.type(text);
  beforeAll(() => {
    TestBed.initTestEnvironment(BrowserTestingModule, platformBrowserTesting());
  });

  beforeEach(() => {
    vi.clearAllMocks();
    pendingLine.set(null);
    vaultRoot.set("/v");
    search.mockImplementation((q: string) => ({
      matches: q
        ? []
        : [
            {
              entry: { path: "Alpha.md", title: "Alpha", aliases: [] },
              label: "Alpha",
              isAlias: false,
              score: 0,
              ranges: [],
              scattered: false,
            },
          ],
      truncated: false,
    }));
    templateList.mockResolvedValue([
      { path: "T/Daily.md", name: "Daily" },
      { path: "T/Meeting.md", name: "Meeting" },
    ]);
    vi.spyOn(backend, "tags").mockResolvedValue([
      { tag: "todo", count: 3 },
      { tag: "idea", count: 1 },
    ]);
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      providers: [
        {
          provide: SwitcherService,
          useValue: { search, hasNoteNamed: () => false, load: vi.fn() },
        },
        { provide: OutlineService, useValue: { headings } },
        { provide: TemplateService, useValue: { list: templateList, insert } },
        { provide: RecentPickerService, useValue: { vaults, prune: vi.fn(), choose } },
        { provide: WorkspaceService, useValue: { vaultRoot } },
        { provide: LinkPasteService, useValue: { paste } },
        { provide: NewLinkService, useValue: { openCollection } },
        { provide: DocumentService, useValue: { open: docOpen, pendingLine } },
        { provide: EditorService, useValue: { editing: () => true, handle: { scrollToLine } } },
        { provide: TabsService, useValue: { openInNewTab: newTab, openPreview: docOpen } },
        { provide: ReaderTabsService, useValue: { open: openReader } },
        { provide: VaultOpsService, useValue: {} },
        { provide: SearchService, useValue: { setQuery: searchQuery, remember: searchRemember } },
        { provide: ShellService, useValue: { show } },
      ],
    });
    registry = TestBed.inject(CommandRegistry);
    palette = TestBed.inject(PaletteService);
    driver = paletteDriver(palette, TestBed.inject(HxPaletteRegistry));
    registry.register({
      id: "toggle-sidebar",
      group: "View",
      title: "Toggle sidebar",
      run: () => {},
    });
    registry.register({ id: "zoom-in", group: "View", title: "Zoom in", run: () => {} });
    registry.register({
      id: "hidden",
      group: "View",
      title: "Zoom hidden",
      when: () => false,
      run: () => {},
    });
  });

  const kinds = () => driver.items().map((i) => i.kind);

  it("finds notes without a prefix", () => {
    palette.open();
    expect(palette.mode()).toBe("notes");
    expect(kinds()).toEqual(["note"]);
  });

  it("offers Save as link first for one http(s) URL, only in a vault", async () => {
    palette.open("https://example.com/a");
    expect(kinds()).toEqual(["saveLink"]);
    type(" https://example.com/a ");
    const item = driver.current()!;
    expect(item).toEqual({ kind: "saveLink", url: "https://example.com/a" });
    await palette.run(item);
    expect(paste).toHaveBeenCalledWith("https://example.com/a", null);
    expect(palette.visible()).toBe(false);
    vaultRoot.set(null);
    palette.open("https://example.com/a");
    expect(kinds()).not.toContain("saveLink");
  });

  it("opens the New link dialog with the URL on Ctrl/Cmd+Enter", async () => {
    palette.open("https://example.com/a");
    await palette.run(driver.current()!, true);
    expect(openCollection).toHaveBeenCalledWith(null, "https://example.com/a");
    expect(paste).not.toHaveBeenCalled();
  });

  it("treats other text as before", () => {
    for (const q of ["foo", "see https://example.com", "ftp://example.com/a", "https://a b"]) {
      palette.open(q);
      expect(kinds()).not.toContain("saveLink");
    }
  });

  it("lists commands alphabetically after >, skipping unavailable ones", () => {
    palette.open(">");
    expect(palette.mode()).toBe("commands");
    expect(driver.items().map((i) => (i.kind === "command" ? i.command.id : ""))).toEqual([
      "toggle-sidebar",
      "zoom-in",
    ]);
    type(">tsb");
    expect(driver.items().map((i) => (i.kind === "command" ? i.command.id : ""))).toEqual([
      "toggle-sidebar",
    ]);
  });

  it("lists the commands in groups in a fixed order with one heading per group", () => {
    registry.register({ id: "sync", group: "Git", title: "Sync", run: () => {} });
    registry.register({ id: "back", group: "Navigate", title: "Back", run: () => {} });
    registry.register({ id: "open", group: "File", title: "Open", run: () => {} });
    palette.open(">");
    const rows = driver
      .items()
      .map((i) => (i.kind === "command" ? [i.command.id, i.section, i.label] : []));
    expect(rows).toEqual([
      ["open", "File", undefined],
      ["toggle-sidebar", "View", undefined],
      ["zoom-in", undefined, undefined],
      ["back", "Navigate", undefined],
      ["sync", "Git", undefined],
    ]);
  });

  it("ranks a query by match and labels the group instead of headings", () => {
    registry.register({ id: "zoom-out", group: "Edit", title: "Zoom out", run: () => {} });
    type(">zoom");
    const rows = driver
      .items()
      .map((i) => (i.kind === "command" ? [i.command.id, i.section, i.label] : []));
    expect(rows).toEqual([
      ["zoom-in", undefined, "View"],
      ["zoom-out", undefined, "Edit"],
    ]);
  });

  it("puts recently run commands first when the query is empty", async () => {
    palette.open(">");
    await palette.run(driver.items()[1]);
    palette.open(">");
    expect(driver.items().map((i) => (i.kind === "command" ? i.command.id : ""))).toEqual([
      "zoom-in",
      "toggle-sidebar",
    ]);
  });

  it("runs the chosen command and closes", async () => {
    const run = vi.fn();
    registry.register({ id: "x", group: "Other", title: "Xylophone", run });
    palette.open(">xylo");
    await palette.run(driver.current()!);
    expect(run).toHaveBeenCalledOnce();
    expect(palette.visible()).toBe(false);
  });

  it("lists the headings of the open note after @ and scrolls to the chosen one", async () => {
    palette.open("@");
    expect(driver.items().map((i) => (i.kind === "heading" ? i.heading.text : ""))).toEqual([
      "Intro",
      "Details",
    ]);
    type("@det");
    await palette.run(driver.current()!);
    expect(scrollToLine).toHaveBeenCalledWith(5);
    expect(palette.visible()).toBe(false);
  });

  it("lists tags after # and searches the chosen one", async () => {
    palette.open("#");
    await tick();
    expect(driver.items().map((i) => (i.kind === "tag" ? i.tag.tag : ""))).toEqual([
      "todo",
      "idea",
    ]);
    type("#ide");
    await palette.run(driver.current()!);
    expect(show).toHaveBeenCalledWith("search");
    expect(searchQuery).toHaveBeenCalledWith("tag:#idea");
    expect(searchRemember).toHaveBeenCalledWith("tag:#idea");
  });

  it("lists templates after / with the recently inserted first", async () => {
    palette.open("/");
    await tick();
    expect(driver.items().map((i) => (i.kind === "template" ? i.entry.name : ""))).toEqual([
      "Daily",
      "Meeting",
    ]);
    await palette.run(driver.items()[1]);
    expect(insert).toHaveBeenCalledWith({ path: "T/Meeting.md", name: "Meeting" });
    palette.open("/");
    expect(driver.items().map((i) => (i.kind === "template" ? i.entry.name : ""))).toEqual([
      "Meeting",
      "Daily",
    ]);
  });

  it("shows why there are no templates", async () => {
    templateList.mockRejectedValue(new Error("No template folder."));
    palette.open("/");
    await tick();
    expect(driver.items()).toEqual([]);
    expect(palette.notice()).toBe("No template folder.");
    type("");
    TestBed.tick();
    expect(palette.notice()).toBeNull();
  });

  it("openTemplates fails with the reason instead of opening", async () => {
    templateList.mockRejectedValue(new Error("No templates in T."));
    await expect(palette.openTemplates()).rejects.toThrow("No templates in T.");
    expect(palette.visible()).toBe(false);
    templateList.mockResolvedValue([{ path: "T/A.md", name: "A" }]);
    await palette.openTemplates();
    expect(palette.visible()).toBe(true);
    expect(palette.mode()).toBe("templates");
  });

  it("opens the recent vaults after ~", async () => {
    palette.open("~");
    expect(kinds()).toEqual(["vault", "vault"]);
    await palette.run(driver.items()[1]);
    expect(choose).toHaveBeenCalledWith("/b");
  });

  it("switches the mode when the prefix is deleted, without closing", () => {
    palette.open(">zoom");
    expect(palette.mode()).toBe("commands");
    type("zoom");
    expect(palette.mode()).toBe("notes");
    expect(palette.visible()).toBe(true);
    type("@");
    expect(palette.mode()).toBe("headings");
    expect(palette.visible()).toBe(true);
  });

  it("opens a note, in a new tab on request", async () => {
    palette.open();
    await palette.run(driver.current()!);
    expect(docOpen).toHaveBeenCalledWith("/v/Alpha.md");
    palette.open();
    await palette.run(driver.current()!, true);
    expect(newTab).toHaveBeenCalledWith("/v/Alpha.md");
  });

  it("opens a PDF in its tab, with and without the new-tab modifier (#835)", async () => {
    search.mockReturnValue({
      matches: [
        {
          entry: { path: "Papers/Doc.PDF", title: "Doc.PDF", aliases: [] },
          label: "Doc.PDF",
          isAlias: false,
          score: 0,
          ranges: [],
          scattered: false,
        },
        {
          entry: { path: "spec.pdf", title: "spec.pdf", aliases: [], root: "W", rootPath: "/w" },
          label: "spec.pdf",
          isAlias: false,
          score: 0,
          ranges: [],
          scattered: false,
        },
      ],
      truncated: false,
    });
    palette.open();
    await palette.run(driver.items()[0]);
    expect(palette.visible()).toBe(false);
    expect(openReader).toHaveBeenLastCalledWith("/v/Papers/Doc.PDF");
    palette.open();
    await palette.run(driver.items()[1], true);
    expect(openReader).toHaveBeenLastCalledWith("/w/spec.pdf");
    expect(docOpen).not.toHaveBeenCalled();
    expect(newTab).not.toHaveBeenCalled();
  });

  it("registers one mode per prefix, ranking itself, and runs a row with and without Mod", async () => {
    const hx = TestBed.inject(HxPaletteRegistry);
    expect(hx.modes().map((m) => [m.prefix, m.filter])).toEqual(
      ["", ">", "@", "#", "/", "~"].map((prefix) => [prefix, false]),
    );
    palette.open();
    driver.enter(false);
    await tick();
    expect(docOpen).toHaveBeenCalledWith("/v/Alpha.md");
    palette.open();
    driver.enter(true);
    await tick();
    expect(newTab).toHaveBeenCalledWith("/v/Alpha.md");
    expect(palette.visible()).toBe(false);
  });

  it("reports a run that fails", async () => {
    const failed = vi.fn();
    palette.failures.subscribe(failed);
    docOpen.mockRejectedValueOnce(new Error("gone"));
    palette.open();
    driver.enter(false);
    await tick();
    expect(failed).toHaveBeenCalledWith(expect.stringContaining("gone"));
  });

  it("builds the rows: headings, texts, shortcuts and ids", () => {
    registry.register({
      id: "new-note",
      group: "File",
      title: "New note",
      detail: "in Inbox",
      shortcut: "Mod+N",
      run: () => {},
    });
    palette.open(">");
    const [row] = driver.rows();
    expect(row).toMatchObject({ label: "New note", group: "File", detail: "in Inbox" });
    expect(row!.keys).toHaveLength(2);
    search.mockReturnValue({
      matches: [
        {
          entry: { path: "A.md", title: "Alpha", aliases: ["Al"], root: "W", rootPath: "/w" },
          label: "Al",
          isAlias: true,
          score: 0,
          ranges: [{ start: 0, end: 2 }],
          scattered: false,
        },
      ],
      truncated: true,
    });
    type("al");
    expect(driver.rows()[0]).toMatchObject({
      label: "Al",
      detail: "alias of Alpha",
      hint: "W A.md",
      group: "Notes",
      ranges: [{ start: 0, end: 2 }],
    });
    expect(driver.rows()[1]).toMatchObject({ label: "Create “al”", group: "Notes" });
    expect(driver.hints()[0]).toContain("More notes match");
  });

  it.each([
    ["", ["commands", "headings", "tags", "templates", "move", "close"]],
    [">", ["run", "move", "close"]],
    ["@", ["open", "move", "close"]],
    ["~", ["open", "move", "close"]],
    ["https://example.com/a", ["save as link", "New link dialog", "move", "close"]],
    ["al", ["to create", "move", "close"]],
  ])("shows the key hints for %j", (query, labels) => {
    search.mockReturnValue({ matches: [], truncated: false });
    palette.open(query);
    expect(driver.hints()).toEqual(labels);
  });

  it("counts no result for Create note", () => {
    search.mockReturnValue({ matches: [], truncated: false });
    palette.open("al");
    expect(resultsText("notes", driver.rows(), 1)).toBe("No notes match");
    expect(resultsText("notes", driver.rows(), 2)).toBe("1 result");
    expect(resultsText("notes", driver.rows(), 3)).toBe("2 results");
  });

  describe("choices", () => {
    it("lists the entries of a command, filters them and runs the chosen one", async () => {
      const run = vi.fn();
      palette.choose([
        { label: "Alpha", run },
        { label: "Beta", current: true, run: vi.fn() },
        { label: "Gamma", run: vi.fn() },
      ]);
      expect(palette.visible()).toBe(true);
      expect(palette.mode()).toBe("choices");
      // The current entry is not offered.
      expect(driver.items().map((i) => (i.kind === "choice" ? i.choice.label : ""))).toEqual([
        "Alpha",
        "Gamma",
      ]);
      type(">");
      expect(palette.mode()).toBe("choices");
      expect(driver.items()).toHaveLength(0);
      type("alp");
      expect(palette.mode()).toBe("choices");
      expect(driver.items()).toHaveLength(1);
      await palette.run(driver.items()[0]!);
      expect(run).toHaveBeenCalled();
      expect(palette.visible()).toBe(false);
    });

    it("leaves the step when the palette closes or opens again", () => {
      palette.choose([{ label: "Alpha", run: vi.fn() }], "Move a.md to…");
      expect(palette.title()).toBe("Move a.md to…");
      palette.close();
      palette.open(">");
      expect(palette.mode()).toBe("commands");
      expect(palette.title()).toBeNull();
    });
  });
});
