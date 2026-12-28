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
import { TabsService } from "../tabs/tabs.service";
import { TemplateService } from "../templates/template.service";
import { RecentPickerService } from "../workspace/recent-picker.service";
import { VaultOpsService } from "../workspace/vault-ops.service";
import { NewLinkService } from "../links/new-link.service";
import { LinkPasteService } from "../../features/links/link-paste.service";
import { WorkspaceService } from "../workspace/workspace.service";
import { type CommandGroup, CommandRegistry } from "./command-registry";
import { PaletteService, parseQuery } from "./palette.service";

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
  const openPdf = vi.fn();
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
  const createNoteForLink = vi.fn();
  /** A typed text with the pause over. */
  const type = (text: string) => {
    palette.setQuery(text);
    palette.flush();
  };
  const note = (path: string) => ({
    entry: { path, title: path, aliases: [] },
    label: path.replace(/\.md$/u, ""),
    isAlias: false,
    score: 0,
    ranges: [],
    scattered: false,
  });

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
        { provide: SwitcherService, useValue: { search, load: vi.fn() } },
        { provide: OutlineService, useValue: { headings } },
        { provide: TemplateService, useValue: { list: templateList, insert } },
        { provide: RecentPickerService, useValue: { vaults, prune: vi.fn(), choose } },
        { provide: WorkspaceService, useValue: { vaultRoot } },
        { provide: LinkPasteService, useValue: { paste } },
        { provide: NewLinkService, useValue: { openCollection } },
        { provide: DocumentService, useValue: { open: docOpen, pendingLine } },
        { provide: EditorService, useValue: { editing: () => true, handle: { scrollToLine } } },
        { provide: TabsService, useValue: { openInNewTab: newTab, openPreview: docOpen, openPdf } },
        { provide: VaultOpsService, useValue: { createNoteForLink } },
        { provide: SearchService, useValue: { setQuery: searchQuery, remember: searchRemember } },
        { provide: ShellService, useValue: { show } },
      ],
    });
    registry = TestBed.inject(CommandRegistry);
    palette = TestBed.inject(PaletteService);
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

  const kinds = () => palette.items().map((i) => i.kind);

  it("finds notes without a prefix", () => {
    palette.open();
    expect(palette.mode()).toBe("notes");
    expect(kinds()).toEqual(["note"]);
  });

  it("offers Save as link first for one http(s) URL, only in a vault", async () => {
    palette.open("https://example.com/a");
    expect(kinds()).toEqual(["saveLink"]);
    type(" https://example.com/a ");
    const item = palette.current()!;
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
    await palette.run(palette.current()!, true);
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
    expect(palette.items().map((i) => (i.kind === "command" ? i.command.id : ""))).toEqual([
      "toggle-sidebar",
      "zoom-in",
    ]);
    type(">tsb");
    expect(palette.items().map((i) => (i.kind === "command" ? i.command.id : ""))).toEqual([
      "toggle-sidebar",
    ]);
  });

  it("lists the commands in groups in a fixed order with one heading per group", () => {
    registry.register({ id: "sync", group: "Git", title: "Sync", run: () => {} });
    registry.register({ id: "back", group: "Navigate", title: "Back", run: () => {} });
    registry.register({ id: "open", group: "File", title: "Open", run: () => {} });
    palette.open(">");
    const rows = palette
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
    const rows = palette
      .items()
      .map((i) => (i.kind === "command" ? [i.command.id, i.section, i.label] : []));
    expect(rows).toEqual([
      ["zoom-in", undefined, "View"],
      ["zoom-out", undefined, "Edit"],
    ]);
  });

  it("puts recently run commands first when the query is empty", async () => {
    palette.open(">");
    await palette.run(palette.items()[1]);
    palette.open(">");
    expect(palette.items().map((i) => (i.kind === "command" ? i.command.id : ""))).toEqual([
      "zoom-in",
      "toggle-sidebar",
    ]);
  });

  it("runs the chosen command and closes", async () => {
    const run = vi.fn();
    registry.register({ id: "x", group: "Other", title: "Xylophone", run });
    palette.open(">xylo");
    await palette.run(palette.current()!);
    expect(run).toHaveBeenCalledOnce();
    expect(palette.visible()).toBe(false);
  });

  it("lists the headings of the open note after @ and scrolls to the chosen one", async () => {
    palette.open("@");
    expect(palette.items().map((i) => (i.kind === "heading" ? i.heading.text : ""))).toEqual([
      "Intro",
      "Details",
    ]);
    type("@det");
    await palette.run(palette.current()!);
    expect(scrollToLine).toHaveBeenCalledWith(5);
    expect(palette.visible()).toBe(false);
  });

  it("lists tags after # and searches the chosen one", async () => {
    palette.open("#");
    await tick();
    expect(palette.items().map((i) => (i.kind === "tag" ? i.tag.tag : ""))).toEqual([
      "todo",
      "idea",
    ]);
    type("#ide");
    await palette.run(palette.current()!);
    expect(show).toHaveBeenCalledWith("search");
    expect(searchQuery).toHaveBeenCalledWith("tag:#idea");
    expect(searchRemember).toHaveBeenCalledWith("tag:#idea");
  });

  it("lists templates after / with the recently inserted first", async () => {
    palette.open("/");
    await tick();
    expect(palette.items().map((i) => (i.kind === "template" ? i.entry.name : ""))).toEqual([
      "Daily",
      "Meeting",
    ]);
    await palette.run(palette.items()[1]);
    expect(insert).toHaveBeenCalledWith({ path: "T/Meeting.md", name: "Meeting" });
    palette.open("/");
    expect(palette.items().map((i) => (i.kind === "template" ? i.entry.name : ""))).toEqual([
      "Meeting",
      "Daily",
    ]);
  });

  it("shows why there are no templates", async () => {
    templateList.mockRejectedValue(new Error("No template folder."));
    palette.open("/");
    await tick();
    expect(palette.items()).toEqual([]);
    expect(palette.notice()).toBe("No template folder.");
    type("");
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
    await palette.run(palette.items()[1]);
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
    await palette.run(palette.current()!);
    expect(docOpen).toHaveBeenCalledWith("/v/Alpha.md");
    palette.open();
    await palette.run(palette.current()!, true);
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
    await palette.run(palette.items()[0]);
    expect(palette.visible()).toBe(false);
    expect(openPdf).toHaveBeenLastCalledWith("/v/Papers/Doc.PDF");
    palette.open();
    await palette.run(palette.items()[1], true);
    expect(openPdf).toHaveBeenLastCalledWith("/w/spec.pdf");
    expect(docOpen).not.toHaveBeenCalled();
    expect(newTab).not.toHaveBeenCalled();
  });

  it("wraps the selection and has no current item when nothing matches", () => {
    palette.open(">");
    palette.move(-1);
    expect(palette.selected()).toBe(1);
    palette.move(1);
    expect(palette.selected()).toBe(0);
    type(">zzzz");
    expect(palette.current()).toBeNull();
  });

  describe("without a prefix", () => {
    /** The rows as `section:name`, the selected one marked with `*`. */
    const rows = () =>
      palette.items().map((item, i) => {
        const name =
          item.kind === "note"
            ? item.match.entry.path
            : item.kind === "createNote"
              ? `+${item.name}`
              : item.kind === "command"
                ? item.command.title
                : item.kind;
        const section = "section" in item && item.section ? `${item.section}:` : "";
        return `${section}${name}${i === palette.selected() ? "*" : ""}`;
      });
    const command = (title: string, group: CommandGroup = "Other", run = () => {}) =>
      registry.register({ id: title, group, title, run });
    const notes = (...paths: string[]) =>
      search.mockReturnValue({ matches: paths.map(note), truncated: false });

    beforeEach(() => {
      search.mockReturnValue({ matches: [], truncated: false });
    });

    it("lists notes and commands under two headings, the create row ending the notes", () => {
      notes("Zoo.md");
      palette.open("zoo");
      expect(rows()).toEqual(["Notes:Zoo.md*", "Commands:Zoom in"]);
      type("zoom");
      expect(rows()).toEqual(["Notes:Zoo.md*", "+zoom", "Commands:Zoom in"]);
    });

    it("lists only the notes with an empty input, without headings", () => {
      notes("Alpha.md");
      palette.open();
      expect(rows()).toEqual(["Alpha.md*"]);
    });

    it("selects a matching command before Create note, which still creates the note", async () => {
      palette.open("zoom");
      expect(rows()).toEqual(["Notes:+zoom", "Commands:Zoom in*"]);
      palette.move(-1);
      await palette.run(palette.current()!);
      expect(createNoteForLink).toHaveBeenCalledWith("zoom");
    });

    it("selects Create note when commands match only by chance", () => {
      palette.open("tsb");
      expect(rows()).toEqual(["Notes:+tsb*", "Commands:Toggle sidebar"]);
    });

    it.each(["of", "OF", ">of", ">Of"])("lists Open file and Open folder first for %s", (typed) => {
      for (const title of ["Show tasks of the folder", "Open folder", "Zoom off", "Open file"])
        command(title, "File");
      palette.open(typed);
      const titles = palette.items().flatMap((i) => (i.kind === "command" ? i.command.title : []));
      expect(titles.slice(0, 2)).toEqual(["Open file", "Open folder"]);
    });

    it("finds words in any order", () => {
      command("Close tab", "View");
      palette.open(">tab close");
      expect(rows()).toEqual(["Close tab*"]);
    });

    it("finds commands by their group, not by chance letters of a title", () => {
      command("Sync with the remote", "Git");
      command("Toggle formatting toolbox", "View");
      palette.open(">git");
      expect(rows()).toEqual(["Sync with the remote*"]);
    });

    it("ranks a title match before a group match", () => {
      command("Sync with the remote", "Git");
      command("Ignore in Git", "Other");
      palette.open(">git");
      expect(rows()).toEqual(["Ignore in Git*", "Sync with the remote"]);
    });

    it("offers no Create note for a name or alias that a note has", () => {
      search.mockReturnValue({
        matches: [
          { ...note("a/Plan.md"), entry: { path: "a/Plan.md", title: "Plan", aliases: ["Map"] } },
        ],
        truncated: false,
      });
      for (const typed of ["plan", "a/plan", "MAP"]) {
        palette.open(typed);
        expect(palette.items().map((i) => i.kind)).not.toContain("createNote");
      }
    });

    it("searches no commands with a root: filter, and names no note after the filter alone", () => {
      palette.open("root:w zoom");
      expect(rows()).toEqual(["Notes:+root:w zoom*"]);
      palette.open("root:w");
      expect(rows()).toEqual([]);
    });

    it("follows the input 100 ms after the last key", () => {
      vi.useFakeTimers();
      try {
        palette.open();
        palette.setQuery("zo");
        vi.advanceTimersByTime(60);
        palette.setQuery("zoom");
        vi.advanceTimersByTime(99);
        expect(palette.query()).toBe("zoom");
        expect(rows()).toEqual([]);
        vi.advanceTimersByTime(1);
        expect(rows()).toEqual(["Notes:+zoom", "Commands:Zoom in*"]);
      } finally {
        vi.useRealTimers();
      }
    });

    it("gives Enter the entry of the typed text before the pause ends", () => {
      palette.open(">toggle");
      palette.setQuery(">zoom");
      const item = palette.take();
      expect(item?.kind === "command" && item.command.id).toBe("zoom-in");
    });

    it("drops the pause when the palette closes", () => {
      vi.useFakeTimers();
      try {
        palette.open(">");
        palette.setQuery(">zoom");
        palette.close();
        vi.advanceTimersByTime(200);
        expect(palette.searched()).toBe(">");
      } finally {
        vi.useRealTimers();
      }
    });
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
      expect(palette.items().map((i) => (i.kind === "choice" ? i.choice.label : ""))).toEqual([
        "Alpha",
        "Gamma",
      ]);
      type("alp");
      expect(palette.mode()).toBe("choices");
      expect(palette.items()).toHaveLength(1);
      await palette.run(palette.items()[0]!);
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
