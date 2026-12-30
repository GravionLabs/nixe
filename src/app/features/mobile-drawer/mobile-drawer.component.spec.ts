// @vitest-environment jsdom
import "@angular/compiler";
import { readFileSync } from "node:fs";
import { Component } from "@angular/core";
import { TestBed } from "@angular/core/testing";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn() }));

import { CommandRegistry } from "../../core/commands/command-registry";
import { backend } from "../../core/file/backend";
import { NoteSheetService } from "../note-sheet/note-sheet.service";
import { SyncSheetService } from "../sync-indicator/sync-sheet.service";
import { renderDrawer } from "./mobile-drawer.testing";

@Component({ selector: "app-sidebar", template: "tree" })
class StubSidebarComponent {}
@Component({ selector: "app-search", template: "search" })
class StubSearchComponent {}
@Component({ selector: "app-bookmarks", template: "bookmarks" })
class StubBookmarksComponent {}
@Component({ selector: "app-tasks", template: "tasks" })
class StubTasksComponent {}
@Component({ selector: "app-tags", template: "tags" })
class StubTagsComponent {}
@Component({ selector: "app-bases", template: "bases" })
class StubBasesComponent {}
@Component({ selector: "app-git", template: "git" })
class StubGitComponent {}
@Component({ selector: "app-history", template: "history" })
class StubHistoryComponent {}

const template = readFileSync(
  "src/app/features/mobile-drawer/mobile-drawer.component.html",
  "utf8",
);

const STUBS = [
  StubSidebarComponent,
  StubSearchComponent,
  StubBookmarksComponent,
  StubTasksComponent,
  StubTagsComponent,
  StubBasesComponent,
  StubGitComponent,
  StubHistoryComponent,
];

const render = (opts?: Parameters<typeof renderDrawer>[2]) => renderDrawer(STUBS, template, opts);

/** Lets the promises of a click settle. */
const settle = () => new Promise((resolve) => setTimeout(resolve));

/** Registers a stand-in for the command `id`. */
function command(id: string) {
  const run = vi.fn();
  TestBed.inject(CommandRegistry).register({ id, group: "File", title: id, run });
  return run;
}

describe("MobileDrawerComponent", () => {
  afterEach(() => vi.restoreAllMocks());

  it("is the content of the drawer only: the sheet around it is the shell's", () => {
    const r = render();
    expect(r.q("hx-drawer")).toBeNull();
    expect(r.fixture.nativeElement.firstElementChild.className).toBe("drawer");
  });

  it("has the vault at the top, the sections of the views and Settings in the footer", () => {
    const r = render();
    r.show();
    expect(r.q(".vault-name")?.textContent?.trim()).toBe("vault");
    expect(r.sections().map((b) => b.getAttribute("aria-label"))).toEqual([
      "Files",
      "Search",
      "Bookmarks",
      "Tasks",
      "Tags",
      "Bases",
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
    expect(new Set(icons).size).toBe(6);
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

  it.each([
    ["tasks", "Tasks", "app-tasks"],
    ["tags", "Tags", "app-tags"],
    ["bases", "Bases", "app-bases"],
    ["git", "Git", "app-git"],
    ["history", "Note history", "app-history"],
  ])("opens the %s view from its entry (#1624)", (id, label, tag) => {
    const r = render({ git: true });
    r.show();
    r.sections()
      .find((b) => b.getAttribute("aria-label") === label)!
      .click();
    r.fixture.detectChanges();
    expect(r.drawer.section()).toBe(id);
    expect([...r.q(".section")!.children].map((c) => c.tagName.toLowerCase())).toEqual([tag]);
  });

  it("offers Git and the history only in a vault under Git, else shows the files (#1624)", () => {
    const r = render({ git: true });
    r.drawer.section.set("history");
    r.show();
    expect(r.sections()).toHaveLength(8);
    r.gitAvailable.set(false);
    r.fixture.detectChanges();
    expect(r.sections()).toHaveLength(6);
    expect(r.q("app-history")).toBeNull();
    expect(r.q("app-sidebar")).not.toBeNull();
  });

  it("closes when a view opens in the note area, such as a comparison of versions (#1624)", async () => {
    const r = render();
    r.show();
    await r.fixture.whenStable();
    r.view.set("compare");
    await r.fixture.whenStable();
    expect(r.drawer.visible()).toBe(false);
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

  it("scans a document into the inbox from the footer on iOS and closes (#1399)", () => {
    vi.spyOn(navigator, "userAgent", "get").mockReturnValue("Mozilla/5.0 (iPhone)");
    const r = render({ vaultRoot: "/docs/vault" });
    const run = command("scan-to-inbox");
    r.show();
    expect(r.q(".scan")?.closest("[hxGroupedGroup]")?.getAttribute("aria-label")).toBe("Inbox");
    expect(r.text(".scan")).toEqual(["Scan document"]);
    r.click(".scan");
    expect(run).toHaveBeenCalledOnce();
    expect(r.drawer.visible()).toBe(false);
  });

  it("offers no scan outside iOS or outside a vault (#1399)", () => {
    const desktop = render();
    desktop.show();
    expect(desktop.q(".settings")).not.toBeNull();
    expect(desktop.q(".scan")).toBeNull();
    vi.spyOn(navigator, "userAgent", "get").mockReturnValue("Mozilla/5.0 (iPhone)");
    const noVault = render({ vaultRoot: null });
    noVault.show();
    expect(noVault.q(".settings")).not.toBeNull();
    expect(noVault.q(".scan")).toBeNull();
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
