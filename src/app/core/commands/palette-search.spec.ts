// @vitest-environment jsdom
import "@angular/compiler";
import { TestBed } from "@angular/core/testing";
import { BrowserTestingModule, platformBrowserTesting } from "@angular/platform-browser/testing";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));

import { EditorService } from "../editor/editor.service";
import { backend } from "../file/backend";
import { DocumentService } from "../file/document.service";
import { SearchService } from "../index/search.service";
import { NewLinkService } from "../links/new-link.service";
import { OutlineService } from "../outline/outline.service";
import { ShellService } from "../shell/shell.service";
import { SwitcherService } from "../switcher/switcher.service";
import { TabsService } from "../tabs/tabs.service";
import { TemplateService } from "../templates/template.service";
import { RecentPickerService } from "../workspace/recent-picker.service";
import { VaultOpsService } from "../workspace/vault-ops.service";
import { WorkspaceService } from "../workspace/workspace.service";
import { WorkspacesService } from "../workspace/workspaces.service";
import { LinkPasteService } from "../links/link-paste.service";
import { type CommandGroup, CommandRegistry } from "./command-registry";
import { HxPaletteRegistry } from "@gravionlabs/helix-app";
import { PaletteService } from "./palette.service";
import { firstChoice } from "./palette-search";
import { paletteDriver } from "./palette.testing";

describe("PaletteService without a prefix", () => {
  let registry: CommandRegistry;
  let palette: PaletteService;
  const search = vi.fn();
  const hasNoteNamed = vi.fn();
  const createNoteForLink = vi.fn();
  let driver: ReturnType<typeof paletteDriver>;
  const type = (text: string) => driver.type(text);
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

  /** The palette over `switcher`; null for the real `SwitcherService`. */
  const setup = (switcher: object | null) => {
    const unused = [
      OutlineService,
      TemplateService,
      RecentPickerService,
      LinkPasteService,
      NewLinkService,
      DocumentService,
      EditorService,
      TabsService,
      SearchService,
      ShellService,
    ];
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      providers: [
        ...(switcher ? [{ provide: SwitcherService, useValue: switcher }] : []),
        { provide: WorkspacesService, useValue: { searchRoots: () => null } },
        { provide: VaultOpsService, useValue: { createNoteForLink } },
        { provide: WorkspaceService, useValue: { vaultRoot: () => "/v", vaultFiles: () => [] } },
        ...unused.map((provide) => ({ provide, useValue: {} })),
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
  };

  beforeEach(() => {
    vi.clearAllMocks();
    search.mockReturnValue({ matches: [], truncated: false });
    hasNoteNamed.mockImplementation((typed: string) => typed === "zoo");
    setup({ search, hasNoteNamed, load: vi.fn() });
  });

  /** The rows as `section:name`, the selected one marked with `*`. */
  const rows = () =>
    driver.items().map((item, i, all) => {
      const name =
        item.kind === "note"
          ? item.match.entry.path
          : item.kind === "createNote"
            ? `+${item.name}`
            : item.kind === "command"
              ? item.command.title
              : item.kind;
      const section = "section" in item && item.section ? `${item.section}:` : "";
      return `${section}${name}${i === firstChoice(all) ? "*" : ""}`;
    });
  const command = (title: string, group: CommandGroup = "Other", run = () => {}) =>
    registry.register({ id: title, group, title, run });
  const notes = (...paths: string[]) =>
    search.mockReturnValue({ matches: paths.map(note), truncated: false });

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
    await palette.run(driver.items()[0]!);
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
    const titles = driver.items().flatMap((i) => (i.kind === "command" ? i.command.title : []));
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

  it("offers no Create note for the path of a note, which the ranking does not match", async () => {
    vi.spyOn(backend, "notes").mockResolvedValue([
      { path: "a/Plan.md", title: "Plan", aliases: [] },
    ]);
    vi.spyOn(backend, "listVaultFiles").mockResolvedValue([]);
    setup(null);
    palette.open();
    await TestBed.inject(SwitcherService).load();
    type("a/plan");
    expect(rows()).toEqual([]);
    type("a/pla");
    expect(rows()).toEqual(["Notes:+a/pla*"]);
  });

  it("searches no commands with a root: filter, and names no note after the filter alone", () => {
    palette.open("root:w zoom");
    expect(rows()).toEqual(["Notes:+root:w zoom*"]);
    palette.open("root:w");
    expect(rows()).toEqual([]);
  });
});
