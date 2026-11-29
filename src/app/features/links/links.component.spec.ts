// @vitest-environment jsdom
import "@angular/compiler";
import { signal } from "@angular/core";
import { TestBed } from "@angular/core/testing";
import { BrowserTestingModule, platformBrowserTesting } from "@angular/platform-browser/testing";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(),
  convertFileSrc: (path: string) => `asset://${path}`,
}));
vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn() }));
vi.mock("@tauri-apps/plugin-dialog", () => ({ open: vi.fn() }));
vi.mock("@tauri-apps/plugin-opener", () => ({ openUrl: vi.fn() }));

import { invoke } from "@tauri-apps/api/core";
import { openUrl } from "@tauri-apps/plugin-opener";
import type { BaseResult, IndexStatus } from "../../core/file/backend";
import { IndexService } from "../../core/index/index.service";
import { SearchService } from "../../core/index/search.service";
import { NewLinkService } from "../../core/links/new-link.service";
import { SettingsService } from "../../core/settings/settings.service";
import { ShellService } from "../../core/shell/shell.service";
import { TabsService } from "../../core/tabs/tabs.service";
import { FolderRolesService } from "../../core/workspace/folder-roles.service";
import { WorkspaceService } from "../../core/workspace/workspace.service";
import { LinksNavigationComponent } from "./links-navigation.component";
import { LinksViewService } from "./links-view.service";
import { LinksComponent } from "./links.component";

const invokeMock = vi.mocked(invoke);

const note = (title: string, status: string, url = `https://example.com/${title}`, tags = "") =>
  `---\ntype: link\nurl: ${url}\ntitle: ${title}\n${tags && `tags: ${tags}\n`}status: ${status}\n---\n\n## Notes\n`;

const COLUMNS = ["file.name", "title", "site", "tags", "saved", "status", "url", "description"];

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
  let folders: string[];

  /** What the core answers for the files of the fake vault. */
  const answer = (): BaseResult => ({
    view: "Links",
    columns: COLUMNS.map((id) => ({ id, label: id })),
    rows: [...files].map(([path, content]) => {
      const value = (key: string) => new RegExp(`^${key}: (.*)$`, "m").exec(content)?.[1] ?? null;
      return {
        path: path.slice("/vault/".length),
        cover: null,
        cells: COLUMNS.map((id) => ({ type: "text", value: value(id) })),
      };
    }),
    grouping: null,
    unsupported: [],
  });

  beforeAll(() => TestBed.initTestEnvironment(BrowserTestingModule, platformBrowserTesting()));

  beforeEach(() => {
    vi.clearAllMocks();
    tabs.notice.set(null);
    state.set({ state: "ready" } as IndexStatus);
    files = new Map([
      ["/vault/Links/One.md", note("One", "unread")],
      ["/vault/Links/Recipes/Two.md", note("Two", "read", undefined, "food")],
    ]);
    folders = ["Empty", "Recipes"];
    invokeMock.mockImplementation(async (command: string, args?: unknown) => {
      const a = args as Record<string, string>;
      if (command === "base_query") return answer();
      if (command === "list_folders") return folders;
      if (command === "read_text_file") return files.get(a["path"]!);
      if (command === "replace_text_file") files.set(a["path"]!, a["content"]!);
      return undefined;
    });
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      providers: [
        { provide: IndexService, useValue: { status: state, revision } },
        { provide: SettingsService, useValue: { previewTabs: signal(false), linksNavWidth } },
        { provide: SearchService, useValue: search },
        { provide: ShellService, useValue: shell },
        { provide: TabsService, useValue: tabs },
        { provide: FolderRolesService, useValue: { roles: signal([]) } },
        { provide: WorkspaceService, useValue: { vaultRoot: signal("/vault"), vaultFiles } },
      ],
    });
    for (const component of [LinksComponent, LinksNavigationComponent])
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
    return {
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
    const { heading, marked, titles, entry, settle } = await shown("dashboard");
    expect(heading()).toBe("Dashboard");
    expect(marked()).toEqual(["Dashboard"]);
    expect(titles()).toEqual([]);
    entry("page", "Pinned").click();
    await settle();
    expect(heading()).toBe("Pinned");
    expect(marked()).toEqual(["Pinned"]);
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

  it("sorts the Links page up and down", async () => {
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
    el.querySelector("app-panel-resizer")!.dispatchEvent(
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
      "Status",
    ]);
    expect(titles()).toEqual(["One"]);
  });

  it("writes the status into the frontmatter and back", async () => {
    const { titles, button, view, settle, el } = await shown();
    button("Mark One read").click();
    await settle();
    expect(files.get("/vault/Links/One.md")).toBe(note("One", "read"));
    expect(titles()).toEqual([]);
    expect(el.textContent).toContain("No unread links.");

    view.status.set("all");
    await settle();
    button("Mark One unread").click();
    await settle();
    expect(files.get("/vault/Links/One.md")).toBe(note("One", "unread"));
    expect(button("Mark One read")).not.toBeNull();
  });

  it("keeps the old status and says why when the note cannot be written", async () => {
    const { titles, button, settle } = await shown();
    const answers = invokeMock.getMockImplementation()!;
    invokeMock.mockImplementation(async (command: string, args?: unknown) => {
      if (command === "replace_text_file") throw new Error("read-only");
      return answers(command, args as never);
    });
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    button("Mark One read").click();
    await settle();
    expect(titles()).toEqual(["One"]);
    expect(tabs.notice()).toBe("One was not marked read: read-only");
  });

  it("opens the note on a click and the page with Ctrl or Cmd", async () => {
    const { el, settle } = await shown();
    const title = el.querySelector<HTMLButtonElement>(".card-title")!;
    title.click();
    await settle();
    expect(tabs.openInNewTab).toHaveBeenCalledWith("/vault/Links/One.md");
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
});
