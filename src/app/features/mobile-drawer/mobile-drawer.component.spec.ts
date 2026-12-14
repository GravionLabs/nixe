// @vitest-environment jsdom
import "@angular/compiler";
import { readFileSync } from "node:fs";
import { Component, signal } from "@angular/core";
import { TestBed } from "@angular/core/testing";
import { BrowserTestingModule, platformBrowserTesting } from "@angular/platform-browser/testing";
import {
  HxGroupedFooter,
  HxGroupedGroup,
  HxGroupedIcon,
  HxGroupedList,
  HxGroupedRow,
  HxGroupedValue,
} from "@gravionlabs/helix-app";
import { HxListRow, HxSelectButton, HxSelectButtonOption } from "@gravionlabs/helix-ui";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn() }));
vi.mock("@tauri-apps/plugin-dialog", () => ({ open: vi.fn() }));

import { CommandRegistry } from "../../core/commands/command-registry";
import { backend } from "../../core/file/backend";
import { DocumentService } from "../../core/file/document.service";
import { GitService } from "../../core/git/git.service";
import { MobileDrawerService } from "../../core/shell/mobile-drawer.service";
import { SettingsService } from "../../core/settings/settings.service";
import { SwitcherService } from "../../core/switcher/switcher.service";
import { WorkspaceService } from "../../core/workspace/workspace.service";
import { NoteSheetService } from "../note-sheet/note-sheet.service";
import { SyncSheetService } from "../sync-indicator/sync-sheet.service";
import { MobileDrawerComponent } from "./mobile-drawer.component";

@Component({ selector: "app-sidebar", template: "tree" })
class StubSidebarComponent {}
@Component({ selector: "app-search", template: "search" })
class StubSearchComponent {}
@Component({ selector: "app-bookmarks", template: "bookmarks" })
class StubBookmarksComponent {}

function render(
  opts: {
    vaultRoot?: string | null;
    root?: string | null;
    repository?: boolean;
    recent?: string[];
    vaults?: string[];
  } = {},
) {
  const sync = vi.fn();
  const syncState = signal({ phase: "idle", message: "" });
  const path = signal<string | null>("/vault/a.md");
  const open = vi.fn((p: string) => {
    path.set(p);
    return Promise.resolve();
  });
  const openWithDialog = vi.fn().mockResolvedValue(undefined);
  const openFolderWithDialog = vi.fn().mockResolvedValue(undefined);
  const openRecent = vi.fn().mockResolvedValue(true);
  const vaultRoot = opts.vaultRoot === undefined ? "/vault" : opts.vaultRoot;
  TestBed.resetTestingModule();
  TestBed.configureTestingModule({
    providers: [
      { provide: DocumentService, useValue: { path, open, openWithDialog } },
      {
        provide: WorkspaceService,
        useValue: {
          vaultRoot: signal(vaultRoot),
          root: signal(opts.root === undefined ? vaultRoot : opts.root),
          openFolderWithDialog,
          openRecent,
        },
      },
      {
        provide: GitService,
        useValue: { status: signal(opts.repository ? {} : null), syncState, sync },
      },
      {
        provide: SettingsService,
        useValue: { recentVaults: signal(opts.vaults ?? ["/vault", "/other/Work"]) },
      },
      { provide: SwitcherService, useValue: { recentNotes: signal(opts.recent ?? []) } },
    ],
  });
  TestBed.overrideComponent(MobileDrawerComponent, {
    set: {
      imports: [
        HxGroupedFooter,
        HxGroupedGroup,
        HxGroupedIcon,
        HxGroupedList,
        HxGroupedRow,
        HxGroupedValue,
        HxListRow,
        HxSelectButton,
        HxSelectButtonOption,
        StubSidebarComponent,
        StubSearchComponent,
        StubBookmarksComponent,
      ],
      templateUrl: undefined,
      styleUrl: undefined,
      template: readFileSync("src/app/features/mobile-drawer/mobile-drawer.component.html", "utf8"),
    },
  });
  const fixture = TestBed.createComponent(MobileDrawerComponent);
  fixture.detectChanges();
  const drawer = TestBed.inject(MobileDrawerService);
  const el = fixture.nativeElement as HTMLElement;
  const q = (s: string) => el.querySelector<HTMLElement>(s);
  const all = (s: string) => [...el.querySelectorAll<HTMLElement>(s)];
  const text = (s: string) => all(s).map((e) => e.textContent?.trim());
  const click = (s: string) => {
    q(s)!.click();
    fixture.detectChanges();
  };
  const show = () => {
    drawer.open();
    fixture.detectChanges();
  };
  const touch = (type: string, x: number, y: number) => {
    const e = new Event(type, { bubbles: true });
    const t = [{ clientX: x, clientY: y }];
    Object.assign(e, { touches: t, changedTouches: t });
    document.dispatchEvent(e);
    fixture.detectChanges();
  };
  const sections = () => all("hx-select-button button");
  return {
    fixture,
    drawer,
    path,
    open,
    openWithDialog,
    openFolderWithDialog,
    openRecent,
    sync,
    syncState,
    q,
    all,
    text,
    click,
    show,
    touch,
    sections,
  };
}

/** Lets the promises of a click settle. */
const settle = () => new Promise((resolve) => setTimeout(resolve));

/** Registers a stand-in for the command `id`. */
function command(id: string) {
  const run = vi.fn();
  TestBed.inject(CommandRegistry).register({ id, group: "File", title: id, run });
  return run;
}

describe("MobileDrawerComponent", () => {
  beforeAll(() => {
    TestBed.initTestEnvironment(BrowserTestingModule, platformBrowserTesting());
  });

  afterEach(() => vi.restoreAllMocks());

  it("is the content of the drawer only: the sheet around it is the shell's", () => {
    const r = render();
    expect(r.q("hx-drawer")).toBeNull();
    expect(r.fixture.nativeElement.firstElementChild.className).toBe("drawer");
  });

  it("has the vault at the top, the sections Files, Search and Bookmarks and Settings in the footer", () => {
    const r = render();
    r.show();
    expect(r.q(".vault-name")?.textContent?.trim()).toBe("vault");
    expect(r.sections().map((b) => b.getAttribute("aria-label"))).toEqual([
      "Files",
      "Search",
      "Bookmarks",
    ]);
    expect(r.q("footer .settings")?.textContent?.trim()).toBe("Settings");
    // LaTeX, the theme and the photo are no longer drawer actions.
    expect(r.q(".latex")).toBeNull();
    expect(r.q(".theme")).toBeNull();
    expect(r.q(".photo")).toBeNull();
    expect(r.q("app-backlinks")).toBeNull();
  });

  it("shows the sections as icons with their names as accessible name and tooltip", async () => {
    const r = render();
    r.show();
    for (const button of r.sections()) {
      expect(button.textContent?.trim()).toBe("");
      expect(button.querySelector("svg[aria-hidden='true'] path")?.getAttribute("d")).toBeTruthy();
    }
    const icons = r.all("hx-select-button path").map((p) => p.getAttribute("d"));
    expect(new Set(icons).size).toBe(3);
    r.sections()[1].dispatchEvent(new FocusEvent("focusin", { bubbles: true }));
    r.sections()[1].dispatchEvent(new MouseEvent("mouseenter"));
    await vi.waitFor(() =>
      expect(document.querySelector("[role='tooltip']")?.textContent?.trim()).toBe("Search"),
    );
  });

  it("shows one section at a time and keeps the chosen one", () => {
    const r = render();
    r.show();
    expect(r.q("app-sidebar")).not.toBeNull();
    expect(r.q("app-search")).toBeNull();
    r.sections()[1].click();
    r.fixture.detectChanges();
    expect(r.q("app-search")).not.toBeNull();
    expect(r.q("app-sidebar")).toBeNull();
    r.sections()[2].click();
    r.fixture.detectChanges();
    expect(r.q("app-bookmarks")).not.toBeNull();
    expect(r.q("app-search")).toBeNull();
    r.drawer.close();
    r.show();
    expect(r.q("app-bookmarks")).not.toBeNull();
    expect(r.sections()[2].getAttribute("aria-pressed")).toBe("true");
  });

  it("shows only the file tree in Files, without the recently opened notes", () => {
    const r = render({ recent: ["Projects/Nixe.md", "a.md"] });
    r.show();
    expect([...r.q(".section")!.children].map((c) => c.tagName.toLowerCase())).toEqual([
      "app-sidebar",
    ]);
    expect(r.q(".section")?.textContent?.trim()).toBe("tree");
  });

  it("outside a vault shows the files only", () => {
    const r = render({ vaultRoot: null, root: "/notes" });
    r.show();
    expect(r.q("hx-select-button")).toBeNull();
    expect(r.q("app-sidebar")).not.toBeNull();
    expect(r.q(".vault-name")?.textContent?.trim()).toBe("notes");
  });

  it("names no vault when none is open", () => {
    const r = render({ vaultRoot: null, root: null });
    r.show();
    expect(r.q(".vault-name")?.textContent?.trim()).toBe("No vault");
    expect(r.q("app-sidebar")).toBeNull();
  });

  it("lists the other vaults under the vault and switches to one", async () => {
    const r = render();
    r.show();
    expect(r.q(".vaults")).toBeNull();
    r.click(".vault-name");
    expect(r.q(".vault-name")?.getAttribute("aria-expanded")).toBe("true");
    expect(r.text(".vault-entry")).toEqual(["Work"]);
    r.click(".vault-entry");
    await settle();
    expect(r.openRecent).toHaveBeenCalledWith("/other/Work");
    expect(r.drawer.visible()).toBe(false);
    // The list is folded the next time.
    r.show();
    expect(r.q(".vaults")).toBeNull();
  });

  it("reports a vault that is gone and stays open", async () => {
    const r = render();
    r.openRecent.mockResolvedValue(false);
    const failed = vi.fn();
    r.fixture.componentInstance.failed.subscribe(failed);
    r.show();
    r.click(".vault-name");
    r.click(".vault-entry");
    await settle();
    expect(failed).toHaveBeenCalledWith(expect.stringContaining("/other/Work"));
    expect(r.drawer.visible()).toBe(true);
  });

  it("lists the vaults in Documents on iOS", async () => {
    vi.spyOn(navigator, "userAgent", "get").mockReturnValue("Mozilla/5.0 (iPhone)");
    vi.spyOn(backend, "deviceVaults").mockResolvedValue(["/docs/vault", "/docs/Journal"]);
    const r = render({ vaultRoot: "/docs/vault" });
    r.show();
    r.click(".vault-name");
    await settle();
    r.fixture.detectChanges();
    expect(r.text(".vault-entry")).toEqual(["Journal"]);
    expect(r.q(".open-folder")).toBeNull();
  });

  it("clones a vault from the list of vaults and closes", () => {
    const r = render();
    const run = command("clone-vault");
    r.show();
    r.click(".vault-name");
    r.click(".clone");
    expect(run).toHaveBeenCalledOnce();
    expect(r.drawer.visible()).toBe(false);
  });

  it("opens a file and a folder from the list of vaults and closes", async () => {
    const r = render();
    r.show();
    r.click(".vault-name");
    r.click(".open-file");
    await settle();
    expect(r.openWithDialog).toHaveBeenCalled();
    expect(r.drawer.visible()).toBe(false);
    r.show();
    r.click(".vault-name");
    r.click(".open-folder");
    await settle();
    expect(r.openFolderWithDialog).toHaveBeenCalled();
  });

  it("reports a failed action and stays open", async () => {
    const r = render();
    r.openWithDialog.mockRejectedValue(new Error("no"));
    const failed = vi.fn();
    r.fixture.componentInstance.failed.subscribe(failed);
    r.show();
    r.click(".vault-name");
    r.click(".open-file");
    await settle();
    expect(failed).toHaveBeenCalledWith("no");
    expect(r.drawer.visible()).toBe(true);
  });

  it("opens the settings from the footer and closes", () => {
    const r = render();
    const run = command("open-settings");
    r.show();
    r.click(".settings");
    expect(run).toHaveBeenCalledOnce();
    expect(r.drawer.visible()).toBe(false);
  });

  it("syncs a vault with a repository from the footer and shows the result", () => {
    const r = render({ repository: true });
    r.show();
    expect(r.q("footer .sync")?.textContent?.trim()).toBe("Sync");
    expect(r.q(".sync .hx-grouped-value")).toBeNull();
    r.click(".sync");
    expect(r.sync).toHaveBeenCalledOnce();
    r.syncState.set({ phase: "syncing", message: "Syncing…" });
    r.fixture.detectChanges();
    expect(r.q(".sync .hx-grouped-value")?.textContent?.trim()).toBe("Syncing…");
    expect((r.q(".sync") as HTMLButtonElement).disabled).toBe(true);
  });

  it("announces every result of a sync and shows a failed one in full (#1460)", () => {
    const r = render({ repository: true });
    r.show();
    const status = r.q(".sync-result")!;
    expect(status.getAttribute("role")).toBe("status");
    r.syncState.set({ phase: "done", message: "1 note received" });
    r.fixture.detectChanges();
    expect(status.textContent?.trim()).toBe("1 note received");
    expect(status.classList).toContain("quiet");
    r.syncState.set({ phase: "error", message: "Sync failed: no network" });
    r.fixture.detectChanges();
    expect(status.textContent?.trim()).toBe("Sync failed: no network");
    expect(status.classList).not.toContain("quiet");
  });

  it("shows its commands as grouped lists of vault, sync and app, with icons (#1460)", () => {
    const r = render({ repository: true });
    r.show();
    r.click(".vault-name");
    expect(r.all("hx-grouped-list").map((l) => l.getAttribute("aria-label"))).toEqual([
      "Vault",
      "Menu",
    ]);
    expect(r.all("[hxGroupedGroup]").map((g) => g.getAttribute("aria-label"))).toEqual([
      "Vault",
      "Vaults",
      "Sync",
      "App",
    ]);
    const rows = r.all("button[hx-list-row]");
    expect(rows.map((row) => row.querySelector(".hx-list-row-label")?.textContent?.trim())).toEqual(
      ["vault", "Work", "Clone vault", "Open file", "Open folder", "Sync", "Settings"],
    );
    for (const row of rows) expect(row.querySelector("[hxGroupedIcon] svg path")).not.toBeNull();
    expect(r.q(".vault-name")?.getAttribute("aria-controls")).toBe(r.q(".vaults")?.id);
  });

  it("is one tab stop per list, and the arrow keys reach every row (#1460)", async () => {
    const r = render({ repository: true });
    document.body.append(r.fixture.nativeElement);
    r.show();
    await r.fixture.whenStable();
    const rows = r.all("footer button[hx-list-row]");
    expect(rows.map((row) => row.tabIndex).filter((i) => i === 0)).toHaveLength(1);
    rows[0].focus();
    // The key manager of the CDK reads `keyCode`.
    rows[0].dispatchEvent(
      new KeyboardEvent("keydown", { key: "ArrowDown", keyCode: 40, bubbles: true }),
    );
    expect(document.activeElement).toBe(rows[1]);
    r.fixture.nativeElement.remove();
  });

  it("offers no sync without a repository", () => {
    const r = render();
    r.show();
    expect(r.q(".sync")).toBeNull();
    expect(r.q(".settings")).not.toBeNull();
  });

  it("closes when a note opens", () => {
    const r = render();
    r.show();
    r.path.set("/vault/b.md");
    r.fixture.detectChanges();
    expect(r.drawer.visible()).toBe(false);
  });

  it("does not open by a swipe over the sync sheet", () => {
    const r = render();
    TestBed.inject(SyncSheetService).open();
    r.touch("touchstart", 5, 100);
    r.touch("touchend", 200, 100);
    expect(r.drawer.visible()).toBe(false);
  });

  it("does not open by a swipe over the note sheet", () => {
    const r = render();
    TestBed.inject(NoteSheetService).open();
    r.touch("touchstart", 5, 100);
    r.touch("touchend", 200, 100);
    expect(r.drawer.visible()).toBe(false);
  });

  it("leaves the left edge to going back while asked to, and still closes by a swipe (#1460)", () => {
    const r = render();
    r.fixture.componentInstance.swipeOpens = false;
    r.fixture.detectChanges();
    r.touch("touchstart", 4, 300);
    r.touch("touchend", 180, 300);
    expect(r.drawer.visible()).toBe(false);
    r.show();
    r.touch("touchstart", 250, 300);
    r.touch("touchend", 80, 300);
    expect(r.drawer.visible()).toBe(false);
  });

  it("opens on a swipe from the left edge and closes on a swipe to the left", () => {
    const r = render();
    r.touch("touchstart", 4, 300);
    r.touch("touchend", 180, 300);
    expect(r.drawer.visible()).toBe(true);
    r.touch("touchstart", 250, 300);
    r.touch("touchend", 80, 300);
    expect(r.drawer.visible()).toBe(false);
  });
});
