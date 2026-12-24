// @vitest-environment jsdom
import "@angular/compiler";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { signal } from "@angular/core";
import { TestBed } from "@angular/core/testing";
import { BrowserTestingModule, platformBrowserTesting } from "@angular/platform-browser/testing";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(),
  convertFileSrc: (path: string) => `asset://${path}`,
}));
vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn() }));
vi.mock("@tauri-apps/plugin-dialog", () => ({ ask: vi.fn(async () => true), open: vi.fn() }));
vi.mock("@tauri-apps/plugin-opener", () => ({ openUrl: vi.fn() }));

import { invoke } from "@tauri-apps/api/core";
import { openUrl } from "@tauri-apps/plugin-opener";
import { displayDate } from "../../core/date";
import type { BaseResult, IndexStatus } from "../../core/file/backend";
import { DocumentService } from "../../core/file/document.service";
import { IndexService } from "../../core/index/index.service";
import { SearchService } from "../../core/index/search.service";
import { NewLinkService } from "../../core/links/new-link.service";
import { SettingsService } from "../../core/settings/settings.service";
import { ShellService } from "../../core/shell/shell.service";
import { TabsService } from "../../core/tabs/tabs.service";
import { FolderRolesService } from "../../core/workspace/folder-roles.service";
import { PaletteService } from "../../core/commands/palette.service";
import { VaultOpsService } from "../../core/workspace/vault-ops.service";
import { WorkspaceService } from "../../core/workspace/workspace.service";
import { CollectionActionsService } from "./collection-actions.service";
import { TagActionsService } from "./tag-actions.service";
import { LinkActionsService } from "./link-actions.service";
import { LinkPasteService } from "./link-paste.service";
import { LinksDashboardComponent } from "./links-dashboard.component";
import { LinksNavigationComponent } from "./links-navigation.component";
import { LinksViewService } from "./links-view.service";
import { CollectionMoveDialogComponent } from "./collection-move-dialog.component";
import { LinksComponent } from "./links.component";

const invokeMock = vi.mocked(invoke);

const note = (title: string, status: string, url = `https://example.com/${title}`, tags = "") =>
  `---\ntype: link\nurl: ${url}\ntitle: ${title}\n${tags && `tags: ${tags}\n`}status: ${status}\n---\n\n## Notes\n`;

const COLUMNS = [
  "file.name",
  "title",
  "site",
  "tags",
  "saved",
  "status",
  "url",
  "description",
  "favicon",
  "archive",
  "pinned",
];

describe("LinksComponent", () => {
  let files: Map<string, string>;
  const revision = signal(0);
  const state = signal<IndexStatus>({ state: "ready" } as IndexStatus);
  const tabs = {
    notice: signal<string | null>(null),
    openPreview: vi.fn().mockResolvedValue(undefined),
    openInNewTab: vi.fn().mockResolvedValue(undefined),
    tabsOf: vi.fn().mockReturnValue([]),
  };

  const search = { openWith: vi.fn() };
  const shell = { show: vi.fn() };
  const vaultFiles = signal<readonly string[]>([]);
  const linksNavWidth = signal(220);
  const linksStatus = signal<"unread" | "read" | "all">("unread");
  let folders: string[];
  let colors: Record<string, string>;
  const ops = {
    createFolder: vi.fn(),
    rename: vi.fn(),
    move: vi.fn(),
    trash: vi.fn(),
    dissolveCollection: vi.fn(),
  };
  const save = vi.spyOn(LinkActionsService.prototype, "save");
  let readers: string[];
  let covers: Record<string, string>;

  /** What the core answers for the files of the fake vault. */
  const answer = (): BaseResult => ({
    view: "Links",
    columns: COLUMNS.map((id) => ({ id, label: id })),
    rows: [...files].map(([path, content]) => {
      const value = (key: string) => {
        const found = new RegExp(`^${key}: (.*)$`, "m").exec(content)?.[1] ?? null;
        return found?.startsWith("[") ? (JSON.parse(found) as string[]) : found;
      };
      return {
        path: path.slice("/vault/".length),
        cover: covers[path] ? { type: "url", value: covers[path] } : null,
        cells: COLUMNS.map((id) =>
          id === "pinned" && value(id) !== null
            ? { type: "checkbox", value: value(id) === "true" }
            : { type: "text", value: value(id) },
        ),
      };
    }),
    grouping: null,
    unsupported: [],
  });

  /** The text of a menu entry without its key. */
  const labelOf = (e: Element) => (e.querySelector(".hx-menu-label") ?? e).textContent!.trim();

  beforeAll(() => TestBed.initTestEnvironment(BrowserTestingModule, platformBrowserTesting()));

  beforeEach(() => {
    vi.clearAllMocks();
    tabs.notice.set(null);
    linksStatus.set("unread");
    state.set({ state: "ready" } as IndexStatus);
    files = new Map([
      ["/vault/Links/One.md", note("One", "unread")],
      ["/vault/Links/Recipes/Two.md", note("Two", "read", undefined, "food")],
    ]);
    folders = ["Empty", "Recipes"];
    readers = [];
    covers = {};
    colors = {};
    save.mockResolvedValue(true);
    invokeMock.mockImplementation(async (command: string, args?: unknown) => {
      const a = args as Record<string, string>;
      if (command === "base_query") return answer();
      if (command === "list_folders") return a["path"] === "/vault/Links" ? folders : [];
      if (command === "link_colors") return { ...colors };
      if (command === "set_link_color") {
        colors = { ...colors, [a["collection"]!]: a["color"]! };
        return colors;
      }
      if (command === "path_exists") return false;
      if (command === "collection_contents") return { empty: false, clashes: [] };
      if (command === "link_reader_notes") return readers;
      if (command === "link_archive_states") return {};
      if (command === "read_text_file") return files.get(a["path"]!);
      if (command === "replace_text_file") files.set(a["path"]!, a["content"]!);
      return undefined;
    });
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      providers: [
        { provide: IndexService, useValue: { status: state, revision } },
        {
          provide: SettingsService,
          useValue: { previewTabs: signal(false), linksNavWidth, linksStatus },
        },
        { provide: SearchService, useValue: search },
        { provide: ShellService, useValue: shell },
        { provide: TabsService, useValue: tabs },
        { provide: DocumentService, useValue: { path: signal(null), content: signal("") } },
        { provide: VaultOpsService, useValue: ops },
        { provide: PaletteService, useValue: { choose: vi.fn() } },
        { provide: FolderRolesService, useValue: { roles: signal([]) } },
        { provide: WorkspaceService, useValue: { vaultRoot: signal("/vault"), vaultFiles } },
      ],
    });
    for (const component of [
      CollectionMoveDialogComponent,
      LinksComponent,
      LinksDashboardComponent,
      LinksNavigationComponent,
    ])
      TestBed.overrideComponent(component, { set: { styleUrl: undefined } });
  });

  /** The view on its Links page, or on the page it starts with. */
  async function shown(page: "links" | "dashboard" = "links") {
    if (page === "links") TestBed.inject(LinksViewService).open("links");
    const fixture = TestBed.createComponent(LinksComponent);
    const el = fixture.nativeElement as HTMLElement;
    const settle = async () => {
      for (let i = 0; i < 3; i++) {
        fixture.detectChanges();
        await new Promise((resolve) => setTimeout(resolve));
      }
      fixture.detectChanges();
    };
    await settle();
    const titles = () =>
      [...el.querySelectorAll(".card-title, td .note-link")].map((e) => e.textContent!.trim());
    const button = (label: string) =>
      el.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`)!;
    const entry = (selector: string, label: string) =>
      [...el.querySelectorAll<HTMLButtonElement>(`button.${selector}`)].find(
        (e) => e.querySelector(".hx-list-row-label")!.textContent!.trim() === label,
      )!;
    const counts = (selector: string) =>
      [...el.querySelectorAll(`button.${selector}`)].map((e) =>
        [".hx-list-row-label", ".hx-list-row-meta"]
          .map((part) => e.querySelector(part)?.textContent?.trim())
          .join(" "),
      );
    const heading = () => el.querySelector("h1")!.textContent!.trim();
    const marked = () =>
      [...el.querySelectorAll('[aria-current="page"] .hx-list-row-label')].map((e) =>
        e.textContent!.trim(),
      );
    const searchField = el.querySelector<HTMLInputElement>('input[type="search"]')!;
    const type = (text: string) => {
      searchField.value = text;
      searchField.dispatchEvent(new Event("input"));
    };
    const view = TestBed.inject(LinksViewService);
    /** Chooses an entry of the "…" menu of a card; the menu is an overlay of the document. */
    const choose = async (title: string, item: string) => {
      button(`Actions for ${title}`).click();
      await settle();
      [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')]
        .find((e) => labelOf(e) === item)!
        .click();
      await settle();
    };
    return {
      choose,
      el,
      settle,
      titles,
      button,
      view,
      entry,
      counts,
      heading,
      marked,
      searchField,
      type,
    };
  }

  it("starts with the Dashboard, which is marked", async () => {
    const { heading, marked, entry, settle } = await shown("dashboard");
    expect(heading()).toBe("Dashboard");
    expect(marked()).toEqual(["Dashboard"]);
    entry("page", "Pinned").click();
    await settle();
    expect(heading()).toBe("Pinned");
    expect(marked()).toEqual(["Pinned"]);
  });

  /** A link note that was saved on that day of November 2026. */
  const savedOn = (title: string, day: number) =>
    note(title, "read").replace(
      "status:",
      `saved: 2026-11-${String(day).padStart(2, "0")}T10:00:00Z\nstatus:`,
    );

  /** The Dashboard with what it shows: the tiles and the card titles of a row. */
  async function dashboard() {
    const found = await shown("dashboard");
    const { el } = found;
    const tiles = () =>
      [...el.querySelectorAll(".tile")].map((tile) =>
        [".tile-open", ".count"].map((c) => tile.querySelector(c)!.textContent!.trim()).join(" "),
      );
    const tile = (id: string) =>
      el.querySelector<HTMLButtonElement>(`.tile[data-tile="${id}"] .tile-open`)!;
    const row = (label: string) =>
      [...el.querySelectorAll(`[role="grid"][aria-label="${label}"] .card-title`)].map((e) =>
        e.textContent!.trim(),
      );
    const sections = () =>
      [...el.querySelectorAll(".collection-section h2")].map((h) => h.textContent!.trim());
    return { ...found, tiles, tile, row, sections };
  }

  it("counts links, collections, tags and pinned links in four tiles", async () => {
    const { tiles, el } = await dashboard();
    expect(tiles()).toEqual(["Links 2", "Collections 2", "Tags 1", "Pinned 0"]);
    expect(el.querySelectorAll(".tile-icon path")).toHaveLength(4);
  });

  it("goes to the matching page from a tile", async () => {
    const { tile, heading, titles, view, el, entry, settle } = await dashboard();
    document.body.append(el);
    const back = async () => {
      entry("page", "Dashboard").click();
      await settle();
    };
    tile("links").click();
    await settle();
    expect(heading()).toBe("Links");
    expect(view.status()).toBe("all");
    expect(titles()).toEqual(["One", "Two"]);

    for (const [id, selector, first] of [
      ["collections", "collection", "Empty"],
      ["tags", "tag", "food"],
    ] as const) {
      await back();
      tile(id).click();
      await settle();
      expect(heading()).toBe("Links");
      expect(document.activeElement).toBe(entry(selector, first));
    }

    await back();
    tile("pinned").click();
    await settle();
    expect(heading()).toBe("Pinned");
    el.remove();
  });

  it("shows the ten newest links in the row Recent Links", async () => {
    files = new Map(
      Array.from({ length: 12 }, (_, i) => [
        `/vault/Links/N${i + 1}.md`,
        savedOn(`N${i + 1}`, i + 1),
      ]),
    );
    const { row } = await dashboard();
    expect(row("Recent Links")).toEqual([12, 11, 10, 9, 8, 7, 6, 5, 4, 3].map((n) => `N${n}`));
  });

  it("has a row for every top-level collection, with the links of its sub folders", async () => {
    folders = ["Empty", "Recipes", "Recipes/Cakes"];
    files = new Map([
      ["/vault/Links/Loose.md", savedOn("Loose", 3)],
      ["/vault/Links/Recipes/Soup.md", savedOn("Soup", 1)],
      ["/vault/Links/Recipes/Cakes/Tart.md", savedOn("Tart", 2)],
    ]);
    const { sections, row, el } = await dashboard();
    expect(sections()).toEqual(["Empty", "Recipes"]);
    expect(row("Links of Recipes")).toEqual(["Tart", "Soup"]);
    const empty = el.querySelector('section[aria-label="Collection Empty"]')!;
    expect(empty.textContent).toContain("No links in this collection.");
    expect(empty.querySelector(".color")).not.toBeNull();
  });

  it("shows at most ten cards of a collection", async () => {
    files = new Map(
      Array.from({ length: 11 }, (_, i) => [
        `/vault/Links/Recipes/N${i + 1}.md`,
        savedOn(`N${i + 1}`, i + 1),
      ]),
    );
    const { row } = await dashboard();
    expect(row("Links of Recipes")).toHaveLength(10);
    expect(row("Links of Recipes")).not.toContain("N1");
  });

  it("opens every link, the newest first, with View All of Recent Links", async () => {
    const { button, view, heading, titles, settle } = await dashboard();
    view.sortBy.set("title");
    view.ascending.set(true);
    view.search.set("nothing");
    button("View All recent links").click();
    await settle();
    expect(heading()).toBe("Links");
    expect([view.status(), view.sortBy(), view.ascending(), view.search()]).toEqual([
      "all",
      "saved",
      false,
      "",
    ]);
    expect(titles()).toHaveLength(2);
  });

  it("opens a collection with View All of its row", async () => {
    const { button, heading, titles, settle } = await dashboard();
    button("View All links of Recipes").click();
    await settle();
    expect(heading()).toBe("Collection: Recipes");
    expect(titles()).toEqual(["Two"]);
  });

  it("offers the actions of a card on the Dashboard", async () => {
    const { choose } = await dashboard();
    await choose("One", "Mark read");
    expect(files.get("/vault/Links/One.md")).toBe(note("One", "read"));
  });

  it("shows zeros and how to add a link in an empty vault", async () => {
    files = new Map();
    folders = [];
    const { tiles, el, sections } = await dashboard();
    expect(tiles()).toEqual(["Links 0", "Collections 0", "Tags 0", "Pinned 0"]);
    const hint = el.querySelector(".hint")!.textContent!;
    for (const way of ["New Link", "nixe clip", "browser extension"]) expect(hint).toContain(way);
    expect(sections()).toEqual([]);
    expect(el.querySelector('[aria-label="Recent Links"]')).toBeNull();
  });

  it("starts the Links page with the unread inbox and filters by status", async () => {
    const { titles, view, settle } = await shown();
    expect(view.status()).toBe("unread");
    expect(titles()).toEqual(["One"]);
    view.status.set("all");
    await settle();
    expect(titles()).toEqual(["One", "Two"]);
    view.status.set("read");
    await settle();
    expect(titles()).toEqual(["Two"]);
  });

  it("says how many links the status hides and shows them with Show all", async () => {
    const { el, titles, view, settle } = await shown();
    const line = () => el.querySelector(".hidden-links")?.textContent?.replace(/\s+/g, " ").trim();
    expect(line()).toContain("1 read link hidden");
    view.status.set("read");
    await settle();
    expect(line()).toContain("1 unread link hidden");
    view.status.set("unread");
    await settle();
    el.querySelector<HTMLButtonElement>(".hidden-links button")!.click();
    await settle();
    expect(view.status()).toBe("all");
    expect(titles()).toEqual(["One", "Two"]);
    expect(el.querySelector(".hidden-links")).toBeNull();
  });

  it("keeps the status in the settings", async () => {
    const { view } = await shown();
    view.status.set("all");
    expect(linksStatus()).toBe("all");
  });

  it("starts the Links page with the unread inbox and filters by status", async () => {
    const { el, titles, view, settle } = await shown();
    view.status.set("all");
    view.sortBy.set("title");
    await settle();
    expect(titles()).toEqual(["Two", "One"]);
    el.querySelector<HTMLButtonElement>(".direction")!.click();
    await settle();
    expect(titles()).toEqual(["One", "Two"]);
  });

  it("lists every folder as a collection and every tag with their counts", async () => {
    const { counts, el, settle } = await shown();
    expect(counts("collection")).toEqual(["Empty 0", "Recipes 1"]);
    expect(counts("tag")).toEqual(["food 1"]);
    expect(el.querySelector(".color")).not.toBeNull();
    expect(invokeMock).toHaveBeenCalledWith("list_folders", { path: "/vault/Links" });

    folders = ["Empty", "Recipes", "Recipes/New"];
    vaultFiles.set(["changed"]);
    await settle();
    expect(counts("collection")).toEqual(["Empty 0", "Recipes 1", "New 0"]);
  });

  it("collapses and expands a collection by its button and with Left and Right", async () => {
    folders = ["Recipes", "Recipes/Cakes"];
    const { el, entry, counts, settle } = await shown();
    const press = (key: string) =>
      entry("collection", "Recipes").dispatchEvent(
        new KeyboardEvent("keydown", { key, bubbles: true }),
      );
    press("ArrowLeft");
    await settle();
    expect(counts("collection")).toEqual(["Recipes 1"]);
    expect(entry("collection", "Recipes").getAttribute("aria-expanded")).toBe("false");
    press("ArrowRight");
    await settle();
    expect(counts("collection")).toEqual(["Recipes 1", "Cakes 0"]);
    el.querySelector<HTMLButtonElement>('button[aria-label="Collapse Recipes"]')!.click();
    await settle();
    expect(counts("collection")).toEqual(["Recipes 1"]);
  });

  it("moves through the entries with the arrow keys", async () => {
    const { el, entry } = await shown();
    document.body.append(el);
    const dashboard = entry("page", "Dashboard");
    dashboard.focus();
    dashboard.dispatchEvent(
      new KeyboardEvent("keydown", { key: "ArrowDown", keyCode: 40, bubbles: true }),
    );
    expect(document.activeElement).toBe(entry("page", "Links"));
    el.remove();
  });

  it("filters by a clicked collection or tag and names it in the title", async () => {
    const { entry, titles, heading, marked, view, settle } = await shown();
    view.status.set("all");
    entry("collection", "Recipes").click();
    await settle();
    expect(heading()).toBe("Collection: Recipes");
    expect(marked()).toEqual(["Recipes"]);
    expect(titles()).toEqual(["Two"]);
    entry("tag", "food").click();
    await settle();
    expect(heading()).toBe("Tag: food");
    expect(marked()).toEqual(["food"]);
    expect(titles()).toEqual(["Two"]);
    entry("page", "Links").click();
    await settle();
    expect(heading()).toBe("Links");
    expect(titles()).toEqual(["One", "Two"]);
  });

  it("opens the dialog New link with the chosen collection from the navigation", async () => {
    const { el, entry, settle } = await shown();
    const dialog = () => TestBed.inject(NewLinkService).dialog();
    const press = () =>
      el.querySelector<HTMLButtonElement>("app-links-navigation .new-link")!.click();
    press();
    expect(dialog()).toEqual({ folder: "Links" });
    TestBed.inject(NewLinkService).close();
    entry("collection", "Recipes").click();
    await settle();
    press();
    expect(dialog()).toEqual({ folder: "Links/Recipes" });
  });

  it("ignores a chosen collection that is gone", async () => {
    const { titles, view, heading, settle } = await shown();
    view.status.set("all");
    view.openCollection("Gone");
    await settle();
    expect(heading()).toBe("Links");
    expect(titles()).toEqual(["One", "Two"]);
  });

  it("filters while typing and hands Enter to the vault search", async () => {
    const { type, searchField, titles, heading, view, settle } = await shown("dashboard");
    view.status.set("all");
    type("two");
    await settle();
    expect(heading()).toBe("Links");
    expect(titles()).toEqual(["Two"]);
    expect(search.openWith).not.toHaveBeenCalled();
    searchField.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter" }));
    expect(search.openWith).toHaveBeenCalledWith("two");
    expect(shell.show).toHaveBeenCalledWith("search");
  });

  it("stores the width of the navigation column", async () => {
    const { el, settle } = await shown();
    el.querySelector("app-panel-resizer hx-splitter")!.dispatchEvent(
      new KeyboardEvent("keydown", { key: "ArrowRight" }),
    );
    await settle();
    expect(linksNavWidth()).toBe(236);
    expect(el.querySelector<HTMLElement>("app-links-navigation")!.style.width).toBe("236px");
  });

  it("shows the table with a status column", async () => {
    const { el, titles, view, settle } = await shown();
    view.layout.set("table");
    await settle();
    expect([...el.querySelectorAll("th")].map((th) => th.textContent!.trim())).toEqual([
      "Title",
      "Site",
      "Tags",
      "Saved",
      "Archive",
      "Status",
      "Actions",
    ]);
    expect(titles()).toEqual(["One"]);
  });

  it("writes the status into the frontmatter and back", async () => {
    const { titles, choose, button, view, settle, el } = await shown();
    await choose("One", "Mark read");
    expect(files.get("/vault/Links/One.md")).toBe(note("One", "read"));
    expect(titles()).toEqual([]);
    expect(el.textContent).toContain("No unread links.");

    view.status.set("all");
    view.layout.set("table");
    await settle();
    button("Mark One unread").click();
    await settle();
    expect(files.get("/vault/Links/One.md")).toBe(note("One", "unread"));
    expect(button("Mark One read")).not.toBeNull();
  });

  it("names the icon-only action button of a card in its label and tooltip", async () => {
    const { button } = await shown();
    const more = button("Actions for One");
    expect(more.classList.contains("hx-button-icon-only")).toBe(true);
    more.dispatchEvent(new FocusEvent("focusin", { bubbles: true }));
    await vi.waitFor(() =>
      expect(document.querySelector('[role="tooltip"]')?.textContent?.trim()).toBe(
        "Actions for One",
      ),
    );
    more.dispatchEvent(new FocusEvent("focusout", { bubbles: true }));
  });

  it("keeps the old status and says why when the note cannot be written", async () => {
    const { titles, choose } = await shown();
    const answers = invokeMock.getMockImplementation()!;
    invokeMock.mockImplementation(async (command: string, args?: unknown) => {
      if (command === "replace_text_file") throw new Error("read-only");
      return answers(command, args as never);
    });
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    await choose("One", "Mark read");
    expect(titles()).toEqual(["One"]);
    expect(tabs.notice()).toBe("One was not marked read: read-only");
  });

  describe("the menu of a tag", () => {
    const rename = vi.spyOn(TagActionsService.prototype, "rename");
    const remove = vi.spyOn(TagActionsService.prototype, "remove");
    beforeEach(() => {
      rename.mockResolvedValue(undefined);
      remove.mockResolvedValue(undefined);
    });

    it("renames in place with F2 and Enter, in the links that are shown", async () => {
      const { el, entry, settle } = await shown();
      entry("tag", "food").dispatchEvent(
        new KeyboardEvent("keydown", { key: "F2", bubbles: true }),
      );
      await settle();
      const input = el.querySelector<HTMLInputElement>('input[aria-label="Tag name"]')!;
      expect(input.value).toBe("food");
      input.value = "meals";
      input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
      await settle();
      expect(rename).toHaveBeenCalledWith(
        "food",
        "meals",
        expect.arrayContaining([expect.objectContaining({ path: "Links/Recipes/Two.md" })]),
      );
      expect(el.querySelector('input[aria-label="Tag name"]')).toBeNull();
    });

    it("drops the edit on Escape", async () => {
      const { el, entry, settle } = await shown();
      entry("tag", "food").dispatchEvent(
        new KeyboardEvent("keydown", { key: "F2", bubbles: true }),
      );
      await settle();
      el.querySelector<HTMLInputElement>('input[aria-label="Tag name"]')!.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Escape", bubbles: true }),
      );
      await settle();
      expect(el.querySelector('input[aria-label="Tag name"]')).toBeNull();
      expect(rename).not.toHaveBeenCalled();
    });

    it("opens a menu with Rename and Remove from all links by its button and by Shift+F10", async () => {
      const { el, entry, settle } = await shown();
      el.querySelector<HTMLButtonElement>('button[aria-label="Actions for tag food"]')!.click();
      await settle();
      const labels = () =>
        [...document.querySelectorAll('[role="menuitem"]')].map((e) => labelOf(e));
      expect(labels()).toEqual(expect.arrayContaining(["Rename", "Remove from all links"]));
      document.body.click();
      entry("tag", "food").dispatchEvent(
        new KeyboardEvent("keydown", { key: "F10", shiftKey: true, bubbles: true }),
      );
      await settle();
      expect(labels()).toEqual(expect.arrayContaining(["Rename", "Remove from all links"]));
    });
  });

  describe("editing the title in place", () => {
    const rename = vi.spyOn(LinkActionsService.prototype, "rename");
    beforeEach(() => rename.mockResolvedValue(undefined));

    const start = {
      cards: (el: HTMLElement) => el.querySelector<HTMLElement>(".card-title")!,
      table: (el: HTMLElement) => el.querySelector<HTMLElement>("td .note-link")!,
    };
    const field = (el: HTMLElement) => el.querySelector<HTMLInputElement>("input.title-input");

    it.each(["cards", "table"] as const)(
      "starts on F2 and saves on Enter in the %s",
      async (layout) => {
        const { el, view, settle } = await shown();
        view.layout.set(layout);
        await settle();
        start[layout](el).dispatchEvent(new KeyboardEvent("keydown", { key: "F2", bubbles: true }));
        await settle();
        const input = field(el)!;
        expect(input.value).toBe("One");
        input.value = "  Renamed ";
        input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
        await settle();
        expect(rename).toHaveBeenCalledWith(
          expect.objectContaining({ path: "Links/One.md" }),
          "Renamed",
          "Links",
        );
        expect(field(el)).toBeNull();
      },
    );

    it("starts on a double click without opening the note", async () => {
      const { el, settle } = await shown();
      const title = start.cards(el);
      title.click();
      title.click();
      title.dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
      await settle();
      expect(field(el)).not.toBeNull();
      await new Promise((resolve) => setTimeout(resolve, 300));
      expect(tabs.openInNewTab).not.toHaveBeenCalled();
    });

    it("cancels on Escape and saves nothing for an unchanged title", async () => {
      const { el, settle } = await shown();
      start.cards(el).dispatchEvent(new KeyboardEvent("keydown", { key: "F2", bubbles: true }));
      await settle();
      field(el)!.value = "Other";
      field(el)!.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
      await settle();
      expect(field(el)).toBeNull();
      expect(el.querySelector(".card-title-text")!.textContent).toBe("One");
      start.cards(el).dispatchEvent(new KeyboardEvent("keydown", { key: "F2", bubbles: true }));
      await settle();
      field(el)!.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
      await settle();
      expect(rename).not.toHaveBeenCalled();
    });

    it("refuses an empty title inline and keeps the field", async () => {
      const { el, settle } = await shown();
      start.cards(el).dispatchEvent(new KeyboardEvent("keydown", { key: "F2", bubbles: true }));
      await settle();
      field(el)!.value = "   ";
      field(el)!.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
      await settle();
      expect(field(el)).not.toBeNull();
      expect(el.querySelector(".title-error")!.textContent).toBe("A link needs a title.");
      expect(rename).not.toHaveBeenCalled();
    });
  });

  it("opens the note on a click and the page with Ctrl or Cmd", async () => {
    const { el, settle } = await shown();
    const title = el.querySelector<HTMLButtonElement>(".card-title")!;
    title.click();
    await new Promise((resolve) => setTimeout(resolve, 300));
    await settle();
    expect(tabs.openInNewTab).toHaveBeenCalledWith("/vault/Links/One.md", {});
    expect(openUrl).not.toHaveBeenCalled();

    for (const key of ["ctrlKey", "metaKey"]) {
      title.dispatchEvent(new MouseEvent("click", { bubbles: true, [key]: true }));
      await settle();
    }
    expect(vi.mocked(openUrl).mock.calls).toEqual([
      ["https://example.com/One"],
      ["https://example.com/One"],
    ]);
    expect(tabs.openInNewTab).toHaveBeenCalledTimes(1);
  });

  it("does not open an address that is not of the web", async () => {
    files = new Map([["/vault/Links/Bad.md", note("Bad", "unread", "file:///etc/passwd")]]);
    const { el, settle } = await shown();
    el.querySelector(".card-title")!.dispatchEvent(new MouseEvent("click", { ctrlKey: true }));
    await settle();
    expect(openUrl).not.toHaveBeenCalled();
    expect(tabs.notice()).toBe("Bad has no web address.");
  });

  it("shows the parts of a card: dot, host, collection, date and no read button", async () => {
    files = new Map([
      [
        "/vault/Links/Recipes/Two.md",
        "---\ntype: link\nurl: https://www.example.com/soup\ntitle: Two\nsaved: 2026-11-20\nstatus: unread\n---\n",
      ],
    ]);
    const { el } = await shown();
    const card = el.querySelector(".card")!;
    const text = (selector: string) => card.querySelector(selector)?.textContent?.trim();
    expect(card.querySelector('hx-badge[role="img"][aria-label="Unread"]')).not.toBeNull();
    expect(text(".host")).toBe("example.com");
    expect(text(".collection")).toBe("Recipes");
    expect(text(".saved")).toBe(displayDate(new Date(2026, 10, 20)));
    expect(card.querySelector(".mark")).toBeNull();
  });

  it("does not mark a read link", async () => {
    const { el, view, settle } = await shown();
    view.status.set("read");
    await settle();
    expect(el.querySelector('[aria-label="Unread"]')).toBeNull();
  });

  it("covers a card with the image, then the screenshot, then nothing", async () => {
    const path = "/vault/Links/One.md";
    files = new Map([
      [
        path,
        `${note("One", "unread").replace("---\n\n", 'archive: [".archive/One.png"]\n---\n\n')}`,
      ],
    ]);
    covers = { [path]: "https://example.com/a.png" };
    const { el, settle } = await shown();
    const image = () => el.querySelector<HTMLImageElement>(".cover-image");
    expect(image()!.getAttribute("src")).toBe("https://example.com/a.png");
    image()!.dispatchEvent(new Event("error"));
    await settle();
    expect(image()!.getAttribute("src")).toBe("asset:///vault/Links/.archive/One.png");
    image()!.dispatchEvent(new Event("error"));
    await settle();
    expect(image()).toBeNull();
  });

  it("shows a link icon for a missing favicon and does not ask again", async () => {
    const { el, settle } = await shown();
    const favicon = () => el.querySelector<HTMLImageElement>(".favicon img");
    expect(favicon()!.getAttribute("src")).toBe("https://example.com/favicon.ico");
    favicon()!.dispatchEvent(new Event("error"));
    await settle();
    expect(favicon()).toBeNull();
    expect(el.querySelector(".favicon .link-icon")).not.toBeNull();
    revision.update((r) => r + 1);
    await settle();
    expect(favicon()).toBeNull();
  });

  it("opens each archive format from its badge", async () => {
    files = new Map([
      [
        "/vault/Links/One.md",
        note("One", "unread").replace(
          "---\n\n",
          'archive: [".archive/One.html",".archive/One.pdf"]\n---\n\n',
        ),
      ],
    ]);
    readers = ["Links/One.md"];
    const { el, button, settle } = await shown();
    expect([...el.querySelectorAll(".badge")].map((b) => b.textContent!.trim())).toEqual([
      "Reader",
      "HTML",
      "PDF",
    ]);
    button("Open PDF of One").click();
    await settle();
    expect(invokeMock).toHaveBeenCalledWith("open_link_archive", {
      root: "/vault",
      note: "Links/One.md",
      file: ".archive/One.pdf",
    });
    expect(tabs.openInNewTab).not.toHaveBeenCalled();
    button("Open Reader of One").click();
    await settle();
    expect(tabs.openInNewTab).toHaveBeenCalledWith("/vault/Links/One.md", { anchor: "Archive" });
  });

  it("shows queued and unavailable copies and follows the event", async () => {
    const { listen } = await import("@tauri-apps/api/event");
    let emit: (payload: unknown) => void = () => undefined;
    vi.mocked(listen).mockImplementation(async (_event, handler) => {
      emit = (payload) => (handler as (e: { payload: unknown }) => void)({ payload });
      return () => undefined;
    });
    const answers = invokeMock.getMockImplementation()!;
    invokeMock.mockImplementation(async (command: string, args?: unknown) =>
      command === "link_archive_states"
        ? {
            "Links/One.md": {
              screenshot: { state: "queued" },
              pdf: { state: "unavailable", reason: "no renderer" },
            },
          }
        : answers(command, args),
    );
    const { el, settle } = await shown();
    const badge = (format: string) =>
      el.querySelector<HTMLElement>(`.card .badge[data-format="${format}"]`);
    expect(badge("screenshot")!.dataset["state"]).toBe("queued");
    expect(badge("pdf")!.dataset["state"]).toBe("unavailable");
    expect(badge("pdf")!.title).toBe("no renderer");
    expect(badge("screenshot")!.matches(":disabled")).toBe(true);
    expect(badge("pdf")!.matches(":disabled")).toBe(true);
    badge("pdf")!.click();
    await settle();
    expect(invokeMock).not.toHaveBeenCalledWith("open_link_archive", expect.anything());
    emit({
      root: "/vault",
      note: "Links/One.md",
      formats: { screenshot: { state: "unavailable", reason: "timeout" } },
    });
    await settle();
    expect(badge("screenshot")!.title).toBe("timeout");
    expect(badge("pdf")).toBeNull();
    // An event of the canonical root of a vault opened through a symlink still counts.
    emit({
      root: "/real/vault",
      note: "Links/One.md",
      formats: { screenshot: { state: "unavailable", reason: "timeout" } },
    });
    await settle();
    expect(invokeMock).toHaveBeenCalledWith("link_archive_states", { root: "/vault" });
    // Done without the file in the list: the badge stays, muted, until the list has it.
    emit({
      root: "/vault",
      note: "Links/One.md",
      formats: { screenshot: { state: "done" } },
    });
    await settle();
    expect(badge("screenshot")!.dataset["state"]).toBe("queued");
  });

  it("shows no badge for a stored done without a file", async () => {
    const answers = invokeMock.getMockImplementation()!;
    invokeMock.mockImplementation(async (command: string, args?: unknown) =>
      command === "link_archive_states"
        ? { "Links/One.md": { pdf: { state: "done" }, html: { state: "queued" } } }
        : answers(command, args),
    );
    const { el } = await shown();
    const badge = (format: string) =>
      el.querySelector<HTMLElement>(`.card .badge[data-format="${format}"]`);
    expect(badge("pdf")).toBeNull();
    expect(badge("html")!.dataset["state"]).toBe("queued");
  });

  it("says why an archive file was not opened", async () => {
    readers = [];
    files = new Map([
      [
        "/vault/Links/One.md",
        note("One", "unread").replace("---\n\n", 'archive: [".archive/One.pdf"]\n---\n\n'),
      ],
    ]);
    const { button, settle } = await shown();
    const answers = invokeMock.getMockImplementation()!;
    invokeMock.mockImplementation(async (command: string, args?: unknown) => {
      if (command === "open_link_archive") throw "gone";
      return answers(command, args as never);
    });
    button("Open PDF of One").click();
    await settle();
    expect(tabs.notice()).toBe("The PDF archive of One was not opened: gone");
  });

  it("says when there are no links and when the index failed", async () => {
    files = new Map();
    const { el, settle } = await shown();
    expect(el.textContent).toContain("No links yet.");
    state.set({ state: "error" } as IndexStatus);
    await settle();
    expect(el.querySelector('[role="alert"]')!.textContent).toContain(
      "The vault index is not available.",
    );
  });

  const pinnedNote = (title: string, status = "read") =>
    note(title, status).replace("status:", "pinned: true\nstatus:");
  const menuLabels = () =>
    [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].map(labelOf);

  it.each(["cards", "table"] as const)("offers every action in the menu of the %s", async (as) => {
    const { button, view, settle } = await shown();
    view.layout.set(as);
    await settle();
    button("Actions for One").click();
    await settle();
    expect(menuLabels()).toEqual([
      "Edit",
      "Pin",
      "Mark read",
      // "Move to collection" is a submenu: the links folder (marked, it is the current one) and the collections.
      "✓ Links",
      "Empty",
      "Recipes",
      "New collection…",
      "Open original",
      "Copy URL",
      "Archive again",
      "Delete",
    ]);
  });

  it("offers the menu on the cards of the Dashboard", async () => {
    const { button, settle } = await shown("dashboard");
    button("Actions for One").click();
    await settle();
    expect(menuLabels()).toHaveLength(11);
  });

  it("opens the dialogs from the menu", async () => {
    const { choose } = await shown();
    const actions = TestBed.inject(LinkActionsService);
    await choose("One", "Edit");
    expect(actions.dialog()).toEqual({ mode: "edit", path: "Links/One.md" });
    actions.close();
  });

  it("moves a link from the submenu without a dialog and deletes without asking", async () => {
    const { choose } = await shown();
    const actions = TestBed.inject(LinkActionsService);
    const move = vi.spyOn(actions, "move").mockResolvedValue();
    await choose("One", "Recipes");
    expect(move).toHaveBeenCalledWith(
      expect.objectContaining({ path: "Links/One.md" }),
      "Links/Recipes",
    );
    expect(actions.dialog()).toBeNull();
    const remove = vi.spyOn(actions, "delete").mockResolvedValue();
    await choose("One", "Delete");
    expect(remove).toHaveBeenCalled();
  });

  it("pins a link by writing pinned into its frontmatter", async () => {
    const { choose, el, settle } = await shown();
    expect(el.querySelector(".pin-icon")).toBeNull();
    await choose("One", "Pin");
    expect(files.get("/vault/Links/One.md")).toContain("pinned: true\n");
    revision.update((r) => r + 1);
    await settle();
    expect(el.querySelector('.card [aria-label="Pinned"]')).not.toBeNull();
  });

  it("unpins a link by removing the key", async () => {
    files.set("/vault/Links/One.md", pinnedNote("One", "unread"));
    const { choose } = await shown();
    await choose("One", "Unpin");
    expect(files.get("/vault/Links/One.md")).toBe(note("One", "unread"));
  });

  it("lists the pinned links, read or not, and counts them", async () => {
    files.set("/vault/Links/Recipes/Two.md", pinnedNote("Two"));
    const { el, titles, entry, tiles, settle, heading } = await dashboard();
    expect(tiles()).toContain("Pinned 1");
    const meta = () => entry("page", "Pinned").querySelector(".hx-list-row-meta")!.textContent;
    expect(meta()!.trim()).toBe("1");
    entry("page", "Pinned").click();
    await settle();
    expect(heading()).toBe("Pinned");
    expect(titles()).toEqual(["Two"]);
    expect(el.querySelector(".status-filter")).toBeNull();
    expect(el.querySelector(".layout")).not.toBeNull();
  });

  it("says that no link is pinned", async () => {
    const { el, view, settle } = await shown();
    view.open("pinned");
    await settle();
    expect(el.textContent).toContain("No pinned links.");
  });

  const swatchOf = (element: Element) =>
    element.querySelector(".color")!.getAttribute("data-color");

  it("shows the stored color in the navigation, on the Dashboard and on the cards", async () => {
    colors = { Recipes: "teal", Empty: "mauve" };
    const { el, entry } = await shown("dashboard");
    expect(swatchOf(entry("collection", "Recipes"))).toBe("teal");
    expect(
      entry("collection", "Recipes").querySelector<HTMLElement>(".color")!.style.background,
    ).toBe("var(--h-teal-500)");
    // No stored color, or an unknown one: the default color.
    expect(swatchOf(entry("collection", "Empty"))).toBeNull();
    expect(swatchOf(el.querySelector('[aria-label="Collection Recipes"]')!)).toBe("teal");
    expect(swatchOf(el.querySelector('[aria-label="Collection Empty"]')!)).toBeNull();
    const cards = [...el.querySelectorAll(".card .collection")];
    expect(cards.length).toBeGreaterThan(0);
    expect(cards.map(swatchOf)).toEqual(cards.map(() => "teal"));
  });

  /** The view with the context menu of the collection Recipes. */
  async function collectionMenu(open: "mouse" | "ContextMenu" | "Shift+F10" = "mouse") {
    const found = await shown();
    const row = found.entry("collection", "Recipes");
    const event =
      open === "mouse"
        ? new MouseEvent("contextmenu", { bubbles: true, cancelable: true })
        : new KeyboardEvent("keydown", {
            key: open === "ContextMenu" ? "ContextMenu" : "F10",
            shiftKey: open === "Shift+F10",
            bubbles: true,
            cancelable: true,
          });
    row.dispatchEvent(event);
    await found.settle();
    const pick = async (label: string) => {
      [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')]
        .find((e) => e.textContent!.trim() === label)!
        .click();
      await found.settle();
    };
    /** Opens the submenu "Color". */
    const colorsMenu = async () => {
      const color = [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((e) =>
        e.textContent!.trim().startsWith("Color"),
      )!;
      color.focus();
      color.dispatchEvent(
        new KeyboardEvent("keydown", { key: "ArrowRight", keyCode: 39, bubbles: true }),
      );
      await found.settle();
    };
    return { ...found, event, pick, colorsMenu };
  }

  it("opens the menu of a collection by its button without showing the collection", async () => {
    const { el, view, settle } = await shown("dashboard");
    const open = vi.spyOn(view, "openCollection");
    const button = el.querySelector<HTMLButtonElement>('button[aria-label="Actions of Recipes"]')!;
    // Reachable with Tab; Enter and Space activate a native button as a click.
    expect(button.tabIndex).toBeGreaterThanOrEqual(0);
    button.click();
    await settle();
    expect(menuLabels()).toEqual(expect.arrayContaining(["Rename", "Delete"]));
    expect(open).not.toHaveBeenCalled();
    expect(view.page()).toBe("dashboard");
  });

  it.each(["mouse", "ContextMenu", "Shift+F10"] as const)(
    "offers the actions of a collection in its menu, opened with %s",
    async (open) => {
      colors = { Recipes: "blue" };
      const { event, colorsMenu } = await collectionMenu(open);
      expect(event.defaultPrevented).toBe(true);
      // "Color" carries the mark of its submenu.
      expect(menuLabels().map((label) => label.replace(/\W+$/, ""))).toEqual([
        "Rename",
        "Move",
        "Color",
        "New subcollection",
        "Export as bookmarks",
        "Delete",
      ]);
      await colorsMenu();
      expect(menuLabels().slice(6)).toEqual([
        "Default",
        "Red",
        "Orange",
        "Amber",
        "Green",
        "Teal",
        "✓ Blue",
        "Violet",
        "Pink",
      ]);
    },
  );

  it("stores the color chosen in the menu and shows it", async () => {
    const { pick, colorsMenu, entry } = await collectionMenu();
    await colorsMenu();
    await pick("Violet");
    expect(colors).toEqual({ Recipes: "violet" });
    expect(swatchOf(entry("collection", "Recipes"))).toBe("violet");
  });

  /** Types a name into the open field of the navigation and presses a key there. */
  const type = async (el: HTMLElement, name: string, key: string, settle: () => Promise<void>) => {
    const field = el.querySelector<HTMLInputElement>("app-links-navigation input.edit")!;
    field.value = name;
    field.dispatchEvent(new Event("input"));
    field.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }));
    await settle();
  };
  const field = (el: HTMLElement) => el.querySelector<HTMLInputElement>("input.edit");
  const wait = () => new Promise<void>((resolve) => setTimeout(resolve));

  it("renames a collection in place from the menu", async () => {
    const { pick, el, settle } = await collectionMenu();
    await pick("Rename");
    await wait();
    await settle();
    expect(field(el)!.value).toBe("Recipes");
    ops.rename.mockResolvedValue("/vault/Links/Food");
    await type(el, "Food", "Enter", settle);
    expect(ops.rename).toHaveBeenCalledWith("/vault/Links/Recipes", "Food");
    expect(field(el)).toBeNull();
  });

  it("renames with F2 and with a double click, and Escape keeps the name", async () => {
    const { el, entry, settle } = await shown();
    entry("collection", "Recipes").dispatchEvent(
      new KeyboardEvent("keydown", { key: "F2", bubbles: true, cancelable: true }),
    );
    await settle();
    expect(field(el)!.value).toBe("Recipes");
    await type(el, "Food", "Escape", settle);
    expect(field(el)).toBeNull();
    expect(ops.rename).not.toHaveBeenCalled();
    entry("collection", "Recipes").dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
    await settle();
    expect(field(el)!.value).toBe("Recipes");
  });

  it("creates a sub collection below the chosen one from the menu", async () => {
    const { pick, el, settle, view } = await collectionMenu();
    await pick("New subcollection");
    await wait();
    await settle();
    const row = field(el)!.closest(".name-row")!;
    expect(
      row.previousElementSibling!.querySelector("button.collection")!.getAttribute("title"),
    ).toBe("Recipes");
    await type(el, "Cakes", "Enter", settle);
    expect(ops.createFolder).toHaveBeenCalledWith("/vault/Links/Recipes", "Cakes");
    expect(view.collection()).toBe("Recipes/Cakes");
    expect(colors).toEqual({ "Recipes/Cakes": "red" });
    expect(field(el)).toBeNull();
  });

  it("reports a refused name inline, keeps the field and creates nothing", async () => {
    const { el, settle } = await shown();
    el.querySelector<HTMLButtonElement>(".new-collection")!.click();
    await settle();
    await type(el, "a/b", "Enter", settle);
    expect(el.querySelector(".edit-error")!.textContent).toContain("Not a valid name");
    expect(ops.createFolder).not.toHaveBeenCalled();
    expect(field(el)).not.toBeNull();
  });

  it("cancels a new collection with Escape or an empty name", async () => {
    const { el, settle } = await shown();
    const add = () => el.querySelector<HTMLButtonElement>(".new-collection")!.click();
    add();
    await settle();
    await type(el, "Cakes", "Escape", settle);
    expect(field(el)).toBeNull();
    add();
    await settle();
    await type(el, "  ", "Enter", settle);
    expect(field(el)).toBeNull();
    expect(ops.createFolder).not.toHaveBeenCalled();
  });

  it("adds the input row for a new collection in the chosen one", async () => {
    const { el, entry, settle } = await shown();
    const add = () => el.querySelector<HTMLButtonElement>(".new-collection")!.click();
    const actions = TestBed.inject(CollectionActionsService);
    add();
    expect(actions.editing()).toEqual({ mode: "new", parent: null });
    actions.cancelEdit();
    entry("collection", "Recipes").click();
    await settle();
    add();
    expect(actions.editing()).toEqual({ mode: "new", parent: "Recipes" });
  });

  it("deletes a collection from its menu", async () => {
    const { pick } = await collectionMenu();
    await pick("Delete");
    expect(ops.dissolveCollection).toHaveBeenCalledWith("Recipes");
  });

  /** Drags from `from` and releases over the element `over`. */
  async function drag(from: Element, over: Element | null, settle: () => Promise<void>) {
    document.elementFromPoint = () => over;
    const pointer = (type: string, target: EventTarget, x: number) =>
      target.dispatchEvent(
        Object.assign(new MouseEvent(type, { bubbles: true, button: 0, clientX: x }), {
          pointerType: "mouse",
        }),
      );
    pointer("pointerdown", from, 0);
    pointer("pointermove", window, 40);
    await settle();
    const highlighted = over?.classList.contains("drop-target") ?? false;
    const label = from.ownerDocument.querySelector(".drag-label") ?? null;
    pointer("pointerup", window, 40);
    // The release over the card it started on sends a click.
    (from as HTMLElement).click();
    await settle();
    return { highlighted, label };
  }

  it.each(["cards", "table"] as const)(
    "moves a link of the %s that is dropped on a collection",
    async (layout) => {
      const { el, view, entry, settle } = await shown();
      view.layout.set(layout);
      await settle();
      document.body.append(el);
      const from = el.querySelector(layout === "cards" ? ".card-title-text" : "td .note-link")!;
      const target = entry("collection", "Empty");
      const { highlighted } = await drag(from, target.querySelector("span"), settle);
      expect(highlighted).toBe(false);
      expect(save).toHaveBeenCalledWith("Links/One.md", {}, "Links/Empty");
      expect(tabs.openInNewTab).not.toHaveBeenCalled();
      expect(el.querySelector(".drag-label")).toBeNull();
      el.remove();
    },
  );

  it("marks the target of a drag and moves a link dropped on the Links entry", async () => {
    const { el, view, entry, settle } = await shown();
    view.status.set("all");
    await settle();
    document.body.append(el);
    const card = el.querySelectorAll(".card")[1]!;
    const { highlighted } = await drag(card, entry("page", "Links"), settle);
    expect(highlighted).toBe(true);
    expect(save).toHaveBeenCalledWith("Links/Recipes/Two.md", {}, "Links");
    el.remove();
  });

  it("moves nothing for a drop elsewhere, on the own collection or from a button", async () => {
    const { el, entry, settle } = await shown();
    document.body.append(el);
    const card = el.querySelector(".card")!;
    await drag(card, entry("page", "Dashboard"), settle);
    await drag(card, entry("page", "Links"), settle);
    await drag(el.querySelector(".more")!, entry("collection", "Empty"), settle);
    expect(save).not.toHaveBeenCalled();
    el.remove();
  });

  describe("dragging a collection", () => {
    async function tree() {
      folders = ["Bank", "Bank/Email", "Work"];
      ops.move.mockResolvedValue(["/vault/Links/moved"]);
      const found = await shown();
      document.body.append(found.el);
      const row = (path: string) =>
        found.el.querySelector<HTMLElement>(`button.collection[title="${path}"]`)!;
      const heading = found.el.querySelector<HTMLElement>(".section-head")!;
      return { ...found, row, heading };
    }

    it("moves it onto another collection and marks the target", async () => {
      const { el, row, settle, view } = await tree();
      const { highlighted, label } = await drag(row("Work"), row("Bank"), settle);
      expect(highlighted).toBe(true);
      expect(label?.textContent?.trim()).toBe("Work");
      expect(ops.move).toHaveBeenCalledExactlyOnceWith(["/vault/Links/Work"], "/vault/Links/Bank");
      // The release over the row it started on opens nothing.
      expect(view.collection()).toBeNull();
      el.remove();
    });

    it("moves it to the top level by a drop on the heading", async () => {
      const { el, row, heading, settle } = await tree();
      const { highlighted } = await drag(row("Bank/Email"), heading, settle);
      expect(highlighted).toBe(true);
      expect(ops.move).toHaveBeenCalledExactlyOnceWith(["/vault/Links/Bank/Email"], "/vault/Links");
      el.remove();
    });

    it("does nothing for a drop on itself, a sub collection or the Links entry", async () => {
      const { el, row, entry, settle } = await tree();
      for (const target of [row("Bank"), row("Bank/Email"), entry("page", "Links")]) {
        const { highlighted } = await drag(row("Bank"), target, settle);
        expect(highlighted).toBe(false);
      }
      expect(ops.move).not.toHaveBeenCalled();
      el.remove();
    });
  });

  describe("pasting a URL", () => {
    const paste = vi.spyOn(LinkPasteService.prototype, "paste");
    beforeEach(() => paste.mockResolvedValue(true));

    /** A paste event with `text` on the clipboard, dispatched on `target`. */
    const pasteOn = (target: EventTarget, text: string) => {
      const event = new Event("paste", { bubbles: true, cancelable: true });
      Object.defineProperty(event, "clipboardData", { value: { getData: () => text } });
      target.dispatchEvent(event);
      return event;
    };

    it("saves a URL in the Links view and stops the paste", async () => {
      const { el } = await shown();
      const event = pasteOn(el.querySelector(".content")!, " https://example.com/new ");
      expect(paste).toHaveBeenCalledWith(" https://example.com/new ", null);
      expect(event.defaultPrevented).toBe(true);
    });

    it("saves into the chosen collection", async () => {
      const { view, settle } = await shown();
      view.openCollection("Recipes");
      await settle();
      pasteOn(document.body, "https://example.com/new");
      expect(paste).toHaveBeenCalledWith("https://example.com/new", "Recipes");
    });

    it.each(["just some text", "ftp://example.com/file", "https://a.example/ and more", ""])(
      "does nothing for %j",
      async (text) => {
        await shown();
        const event = pasteOn(document.body, text);
        expect(paste).not.toHaveBeenCalled();
        expect(event.defaultPrevented).toBe(false);
      },
    );

    it("does nothing in an input", async () => {
      const { searchField } = await shown();
      pasteOn(searchField, "https://example.com/new");
      expect(paste).not.toHaveBeenCalled();
    });

    it("does nothing when the focus is outside the view", async () => {
      await shown();
      const outside = document.createElement("div");
      document.body.append(outside);
      pasteOn(outside, "https://example.com/new");
      outside.remove();
      expect(paste).not.toHaveBeenCalled();
    });

    it("saves a URL on the Dashboard into the links folder", async () => {
      await shown("dashboard");
      pasteOn(document.body, "https://example.com/new");
      expect(paste).toHaveBeenCalledWith("https://example.com/new", null);
    });

    it("names the paste in the navigation hint", async () => {
      await shown("dashboard");
      const hint = document.querySelector(".paste-hint");
      expect(hint?.textContent).toContain("or paste a URL with");
      expect(hint?.querySelector("hx-kbd")?.textContent).toMatch(/(Ctrl|⌘).*V/s);
    });
  });

  describe("keys on the list", () => {
    const remove = vi.spyOn(LinkActionsService.prototype, "delete");
    const rename = vi.spyOn(LinkActionsService.prototype, "rename");
    beforeEach(() => {
      remove.mockResolvedValue(undefined);
      rename.mockResolvedValue(undefined);
    });

    const press = (key: string, target: EventTarget = document.body, init: object = {}) => {
      const event = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...init });
      target.dispatchEvent(event);
      return event;
    };
    const selected = (el: HTMLElement, layout: "cards" | "table") =>
      [
        ...el.querySelectorAll(
          layout === "cards" ? ".card.selected .card-title" : "td.selected .note-link",
        ),
      ].map((e) => e.textContent!.trim());

    async function all(layout: "cards" | "table") {
      const found = await shown();
      found.view.status.set("all");
      found.view.layout.set(layout);
      await found.settle();
      return found;
    }

    it.each(["cards", "table"] as const)(
      "selects with the arrow keys in the %s",
      async (layout) => {
        const { el, settle, titles } = await all(layout);
        const [first, second] = titles();
        expect(selected(el, layout)).toEqual([]);
        press("ArrowRight");
        await settle();
        expect(selected(el, layout)).toEqual([first]);
        press("ArrowDown");
        await settle();
        expect(selected(el, layout).length).toBe(1);
        press("ArrowRight");
        press("ArrowRight");
        await settle();
        expect(selected(el, layout)).toEqual([second]);
        press("ArrowLeft");
        press("ArrowUp");
        press("ArrowUp");
        await settle();
        expect(selected(el, layout)).toEqual([first]);
      },
    );

    it("ignores keys from outside the view", async () => {
      const { el, settle } = await all("cards");
      press("ArrowRight");
      await settle();
      const outside = document.createElement("div");
      document.body.append(outside);
      press("F2", outside);
      press("Delete", outside);
      press("ArrowRight", outside);
      outside.remove();
      await settle();
      expect(remove).not.toHaveBeenCalled();
      expect(el.querySelector("input.title-edit, input[name=title]")).toBeNull();
      expect(selected(el, "cards").length).toBe(1);
    });

    it("selects a card with a click", async () => {
      const { el, settle, titles } = await all("cards");
      el.querySelectorAll<HTMLElement>(".card")[1]!.dispatchEvent(
        new MouseEvent("pointerdown", { bubbles: true, button: 0 }),
      );
      await settle();
      expect(selected(el, "cards")).toEqual([titles()[1]]);
    });

    it("opens the selected link on Enter", async () => {
      const { el, settle, titles } = await all("cards");
      press("ArrowRight");
      await settle();
      press("Enter");
      await settle();
      expect(tabs.openInNewTab).toHaveBeenCalledWith(
        expect.stringContaining(`${titles()[0]}.md`),
        {},
      );
      expect(el).toBeTruthy();
    });

    it("opens the page with Ctrl+Enter", async () => {
      const { settle } = await all("cards");
      press("ArrowRight");
      await settle();
      press("Enter", document.body, { ctrlKey: true });
      expect(openUrl).toHaveBeenCalledWith(expect.stringContaining("https://example.com/"));
    });

    it.each(["cards", "table"] as const)(
      "deletes the selected link on Delete in the %s",
      async (layout) => {
        const { settle } = await all(layout);
        press("ArrowRight");
        await settle();
        press("Delete");
        expect(remove).toHaveBeenCalledTimes(1);
        expect(remove).toHaveBeenCalledWith(
          expect.objectContaining({ path: expect.stringContaining(".md") }),
        );
      },
    );

    it("edits the title of the selected link on F2", async () => {
      const { el, settle } = await all("cards");
      press("ArrowRight");
      await settle();
      press("F2");
      await settle();
      expect(el.querySelector<HTMLInputElement>("input.title-input")).not.toBeNull();
    });

    describe("single keys", () => {
      const pin = vi.spyOn(LinkActionsService.prototype, "setPinned");
      const dialog = vi.spyOn(LinkActionsService.prototype, "open");
      const copy = vi.spyOn(LinkActionsService.prototype, "copyUrl");
      const original = vi.spyOn(LinkActionsService.prototype, "openOriginal");
      beforeEach(() => {
        pin.mockResolvedValue(undefined);
        dialog.mockReturnValue(undefined);
        copy.mockResolvedValue(undefined);
        original.mockResolvedValue(undefined);
      });
      const select = async (settle: () => Promise<void>) => {
        press("ArrowRight");
        await settle();
      };

      it("runs the action of the menu entry", async () => {
        const { settle } = await all("cards");
        await select(settle);
        press("p");
        press("m");
        press("e");
        press("c");
        press("O");
        const path = expect.stringContaining(".md");
        expect(pin).toHaveBeenCalledWith(expect.objectContaining({ path }), true);
        expect(dialog).toHaveBeenCalledWith("move", path);
        expect(dialog).toHaveBeenCalledWith("edit", path);
        expect(copy).toHaveBeenCalledTimes(1);
        expect(original).toHaveBeenCalledTimes(1);
      });

      it("toggles read with R", async () => {
        const { settle, titles } = await all("cards");
        await select(settle);
        const first = titles()[0]!;
        press("r");
        await settle();
        const file = [...files].find(([path]) => path.endsWith(`/${first}.md`))![1];
        expect(file).toContain(`status: ${first === "One" ? "read" : "unread"}`);
      });

      it("moves the selection on after R on the Unread page", async () => {
        files.set("/vault/Links/Three.md", note("Three", "unread"));
        const { el, settle, titles } = await shown();
        await select(settle);
        const [first, second] = titles();
        expect(selected(el, "cards")).toEqual([first]);
        press("r");
        await settle();
        expect(titles()).toEqual([second]);
        expect(selected(el, "cards")).toEqual([second]);
      });

      it("focuses the search with / and opens New link with N", async () => {
        const { el, searchField, settle } = await all("cards");
        const slash = press("/");
        expect(slash.defaultPrevented).toBe(true);
        expect(document.activeElement).toBe(el.querySelector("input.search"));
        press("n", searchField);
        expect(TestBed.inject(NewLinkService).dialog()).toBeNull();
        (document.activeElement as HTMLElement).blur();
        press("n");
        await settle();
        expect(TestBed.inject(NewLinkService).dialog()).not.toBeNull();
        TestBed.inject(NewLinkService).close();
      });

      it("ignores the keys in an input, a menu, with a modifier or without a selection", async () => {
        const { el, searchField, settle } = await all("cards");
        press("p");
        await select(settle);
        press("p", searchField);
        press("p", el.querySelector(".card-title")!);
        press("p", document.body, { ctrlKey: true });
        press("p", document.body, { metaKey: true });
        press("p", document.body, { altKey: true });
        press("P", document.body, { shiftKey: true });
        expect(pin).not.toHaveBeenCalled();
        expect(dialog).not.toHaveBeenCalled();
      });
    });

    it("does nothing without a selection", async () => {
      await all("cards");
      press("Delete");
      press("Enter");
      press("F2");
      expect(remove).not.toHaveBeenCalled();
      expect(tabs.openInNewTab).not.toHaveBeenCalled();
    });

    it("leaves the keys of an input, a button and a modified key alone", async () => {
      const { el, searchField, settle } = await all("cards");
      press("ArrowRight");
      await settle();
      press("Delete", searchField);
      press("Delete", el.querySelector(".card-title")!);
      press("Delete", document.body, { shiftKey: true });
      expect(remove).not.toHaveBeenCalled();
    });

    it("forgets a selection that is no longer shown", async () => {
      const { el, view, settle } = await all("cards");
      press("ArrowRight");
      await settle();
      const title = selected(el, "cards")[0];
      view.status.set(title === "One" ? "read" : "unread");
      await settle();
      press("Delete");
      expect(remove).not.toHaveBeenCalled();
    });

    describe("several links", () => {
      beforeEach(() => files.set("/vault/Links/Three.md", note("Three", "unread")));
      /** A press and its release: a card selects on them, a row of the table on the click. */
      const click = (target: Element, init: object = {}, layout = "cards") => {
        const types = layout === "cards" ? ["pointerdown", "pointerup"] : ["click"];
        for (const type of types) {
          target.dispatchEvent(new MouseEvent(type, { bubbles: true, button: 0, ...init }));
        }
      };
      const targets = (el: HTMLElement, layout: "cards" | "table") =>
        layout === "cards"
          ? [...el.querySelectorAll<HTMLElement>(".card")]
          : [...el.querySelectorAll<HTMLElement>("td .note-link")].map(
              (title) => title.closest("tr")!.children[1] as HTMLElement,
            );
      const marked = (el: HTMLElement, layout: "cards" | "table") =>
        [...el.querySelectorAll(layout === "cards" ? ".card" : "tbody tr")]
          .map((e, i) => (e.getAttribute("aria-selected") === "true" ? i : -1))
          .filter((i) => i >= 0);
      const count = (el: HTMLElement) => el.querySelector(".selection-count")?.textContent?.trim();

      it.each(["cards", "table"] as const)(
        "adds and removes with Ctrl+click in the %s",
        async (layout) => {
          const { el, settle } = await all(layout);
          const [one, two, three] = targets(el, layout);
          click(one!, {}, layout);
          click(three!, { ctrlKey: true }, layout);
          await settle();
          expect(marked(el, layout)).toEqual([0, 2]);
          expect(count(el)).toBe("2 selected");
          click(two!, { metaKey: true }, layout);
          click(one!, { ctrlKey: true }, layout);
          await settle();
          expect(marked(el, layout)).toEqual([1, 2]);
          click(three!, {}, layout);
          await settle();
          expect(marked(el, layout)).toEqual([2]);
          expect(count(el)).toBeUndefined();
        },
      );

      it.each(["cards", "table"] as const)(
        "selects a range with Shift in the %s",
        async (layout) => {
          const { el, settle } = await all(layout);
          const items = targets(el, layout);
          click(items[0]!, {}, layout);
          click(items[2]!, { shiftKey: true }, layout);
          await settle();
          expect(marked(el, layout)).toEqual([0, 1, 2]);
          press("ArrowLeft", document.body, { shiftKey: true });
          await settle();
          expect(marked(el, layout)).toEqual([0, 1]);
        },
      );

      it("states the selection on the rows of a multi-selectable grid", async () => {
        const { el, settle } = await all("cards");
        const [one, , three] = targets(el, "cards");
        click(one!);
        click(three!, { ctrlKey: true });
        await settle();
        expect(el.querySelector('.cards[role="grid"]')!.getAttribute("aria-multiselectable")).toBe(
          "true",
        );
        const rows = [...el.querySelectorAll('[role="grid"] > [role="row"]')];
        expect(rows.map((row) => row.getAttribute("aria-selected"))).toEqual([
          "true",
          "false",
          "true",
        ]);
        expect(rows.every((row) => row.querySelector(':scope > [role="gridcell"]'))).toBe(true);
        expect(el.querySelector("article")).toBeNull();
      });

      it("selects all with Ctrl+A and goes back to one with Escape", async () => {
        const { el, settle } = await all("cards");
        press("ArrowRight");
        press("ArrowRight");
        await settle();
        const event = press("a", document.body, { ctrlKey: true });
        await settle();
        expect(event.defaultPrevented).toBe(true);
        expect(marked(el, "cards").length).toBe(el.querySelectorAll(".card").length);
        press("Escape");
        await settle();
        expect(marked(el, "cards")).toEqual([1]);
      });

      it("keeps a Ctrl+click on a title opening the page", async () => {
        const { el, settle } = await all("cards");
        click(el.querySelector(".card")!, {});
        el.querySelectorAll<HTMLElement>(".card")[1]!
          .querySelector(".card-title")!
          .dispatchEvent(new MouseEvent("pointerdown", { bubbles: true, ctrlKey: true }));
        el.querySelectorAll<HTMLElement>(".card")[1]!
          .querySelector<HTMLElement>(".card-title")!
          .dispatchEvent(new MouseEvent("click", { bubbles: true, ctrlKey: true }));
        await settle();
        expect(openUrl).toHaveBeenCalled();
        expect(marked(el, "cards")).toEqual([0]);
      });

      it("acts on the link selected last and deletes all selected with Delete", async () => {
        const deleteAll = vi.spyOn(LinkActionsService.prototype, "deleteAll").mockResolvedValue([]);
        const { el, settle } = await all("cards");
        const items = targets(el, "cards");
        click(items[0]!);
        click(items[1]!, { ctrlKey: true });
        await settle();
        press("Delete");
        expect(remove).not.toHaveBeenCalled();
        expect(deleteAll).toHaveBeenCalledTimes(1);
        expect(deleteAll.mock.calls[0]![0]).toHaveLength(2);
        const last = items[1]!.querySelector(".card-title-text")!.textContent!.trim();
        press("F2");
        await settle();
        expect(el.querySelector<HTMLInputElement>("input.title-input")?.value).toBe(last);
      });

      describe("bar", () => {
        const buttons = (el: HTMLElement) => [
          ...el.querySelectorAll<HTMLButtonElement>(".bulk-bar button"),
        ];
        const press_ = async (el: HTMLElement, label: string) => {
          buttons(el)
            .find((b) => b.textContent!.trim() === label)!
            .click();
        };

        it("is a toolbar only while several links are selected", async () => {
          const { el, settle } = await all("cards");
          expect(el.querySelector(".bulk-bar")).toBeNull();
          press("a", document.body, { ctrlKey: true });
          await settle();
          const bar = el.querySelector(".bulk-bar")!;
          expect(bar.getAttribute("role")).toBe("toolbar");
          expect(buttons(el).map((b) => b.textContent!.trim())).toEqual([
            "Mark read",
            "Mark unread",
            "Pin",
            "Unpin",
            "Add tag",
            "Move to collection",
            "Delete",
          ]);
        });

        it("moves the selected links with the places of the submenu of one link", async () => {
          const moveAll = vi.spyOn(LinkActionsService.prototype, "moveAll").mockResolvedValue([]);
          const { el, settle } = await all("cards");
          press("a", document.body, { ctrlKey: true });
          await settle();
          await press_(el, "Move to collection");
          await settle();
          expect(menuLabels()).toEqual(expect.arrayContaining(["Links", "Empty", "Recipes"]));
          [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')]
            .find((e) => labelOf(e) === "Empty")!
            .click();
          await settle();
          expect(moveAll).toHaveBeenCalledTimes(1);
          const [links, folder] = moveAll.mock.calls[0]!;
          expect(links.map((l) => l.path).sort()).toEqual(
            ["Links/One.md", "Links/Recipes/Two.md", "Links/Three.md"].sort(),
          );
          expect(folder).toBe("Links/Empty");
        });

        it("deletes the selected links and keeps those that failed selected", async () => {
          const deleteAll = vi
            .spyOn(LinkActionsService.prototype, "deleteAll")
            .mockResolvedValue(["Links/One.md"]);
          const { el, settle } = await all("cards");
          press("a", document.body, { ctrlKey: true });
          await settle();
          await press_(el, "Delete");
          await settle();
          expect(deleteAll.mock.calls[0]![0]).toHaveLength(3);
          expect(marked(el, "cards")).toHaveLength(1);
        });

        it("moves the whole selection when a drag starts on a selected card", async () => {
          const moveAll = vi.spyOn(LinkActionsService.prototype, "moveAll").mockResolvedValue([]);
          const { el, entry, settle } = await all("cards");
          document.body.append(el);
          press("a", document.body, { ctrlKey: true });
          await settle();
          const card = el.querySelectorAll(".card")[0]!;
          const { label } = await drag(card, entry("collection", "Empty"), settle);
          expect(label?.textContent?.trim()).toBe("3 links");
          expect(moveAll).toHaveBeenCalledTimes(1);
          expect(moveAll.mock.calls[0]![0]).toHaveLength(3);
          expect(moveAll.mock.calls[0]![1]).toBe("Links/Empty");
          expect(save).not.toHaveBeenCalled();
          // The selection stays.
          expect(marked(el, "cards")).toHaveLength(3);
          el.remove();
        });

        it("selects one card alone when a press on it ends without a drag", async () => {
          const { el, settle } = await all("cards");
          press("a", document.body, { ctrlKey: true });
          await settle();
          const card = el.querySelectorAll<HTMLElement>(".card")[1]!;
          card.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true, button: 0 }));
          await settle();
          expect(marked(el, "cards")).toHaveLength(3);
          card.dispatchEvent(new MouseEvent("pointerup", { bubbles: true, button: 0 }));
          await settle();
          expect(marked(el, "cards")).toEqual([1]);
        });

        it("marks all selected links read and pins them", async () => {
          const { el, settle } = await all("cards");
          press("a", document.body, { ctrlKey: true });
          await settle();
          await press_(el, "Mark read");
          await settle();
          await press_(el, "Pin");
          await settle();
          for (const text of files.values()) {
            expect(text).toContain("status: read\n");
            expect(text).toContain("pinned: true\n");
          }
        });

        it("adds a tag once and keeps the others", async () => {
          const { el, settle } = await all("cards");
          files.set("/vault/Links/Two2.md", note("Two2", "unread", undefined, '["food", "new"]'));
          press("a", document.body, { ctrlKey: true });
          await settle();
          const input = el.querySelector<HTMLInputElement>(".bulk-tag")!;
          input.value = "new";
          input.dispatchEvent(new Event("input"));
          await settle();
          await press_(el, "Add tag");
          await settle();
          for (const text of files.values()) {
            expect(text.match(/new/g)?.length ?? 0).toBeGreaterThan(0);
            expect(text.match(/"new"|\bnew\b/g)).toHaveLength(1);
          }
          expect(files.get("/vault/Links/Recipes/Two.md")).toContain("food");
        });

        it("names the link that cannot be written and keeps it selected", async () => {
          const { el, settle } = await all("cards");
          press("a", document.body, { ctrlKey: true });
          await settle();
          const answers = invokeMock.getMockImplementation()!;
          invokeMock.mockImplementation(async (command: string, args?: unknown) => {
            if (
              command === "replace_text_file" &&
              (args as { path: string }).path === "/vault/Links/One.md"
            )
              throw new Error("changed on disk");
            return answers(command, args as never);
          });
          vi.spyOn(console, "error").mockImplementation(() => undefined);
          await press_(el, "Mark read");
          await settle();
          expect(tabs.notice()).toContain("One (changed on disk)");
          expect(files.get("/vault/Links/Recipes/Two.md")).toContain("status: read");
          expect(files.get("/vault/Links/One.md")).toContain("status: unread");
          expect(marked(el, "cards")).toHaveLength(1);
        });
      });

      it("drops the links a filter hides", async () => {
        const { el, view, settle, titles } = await all("cards");
        press("a", document.body, { ctrlKey: true });
        await settle();
        view.search.set(titles()[0]!);
        await settle();
        expect(el.querySelector(".selection-count")).toBeNull();
        view.search.set("");
        await settle();
        expect(marked(el, "cards").length).toBe(1);
      });

      it("ignores the keys while an input has the focus", async () => {
        const { el, searchField, settle } = await all("cards");
        const event = press("a", searchField, { ctrlKey: true });
        await settle();
        expect(event.defaultPrevented).toBe(false);
        expect(marked(el, "cards")).toEqual([]);
      });
    });
  });
});

describe("the selected row of the Links navigation", () => {
  it("takes the fill of the selected sidebar row through the shared token, not a copy of it", () => {
    const nav = readFileSync(resolve(__dirname, "links-navigation.component.css"), "utf8");
    const sidebar = readFileSync(resolve(__dirname, "../sidebar/sidebar.component.css"), "utf8");
    const styles = readFileSync(resolve(__dirname, "../../../styles.scss"), "utf8");
    expect(nav).toContain("--h-list-row-current-background: var(--nixe-selected-row-background)");
    expect(nav).not.toMatch(/color-mix\(/);
    expect(sidebar).toMatch(
      /\.row\.selected \{\s*background: var\(--nixe-selected-row-background\);/,
    );
    expect(styles).toContain(
      "--nixe-selected-row-background: color-mix(in srgb, var(--h-primary-color) 30%, transparent)",
    );
  });
});
