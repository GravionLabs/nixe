// @vitest-environment jsdom
import "@angular/compiler";
import { readFileSync } from "node:fs";
import { CUSTOM_ELEMENTS_SCHEMA, signal } from "@angular/core";
import { TestBed } from "@angular/core/testing";
import { BrowserTestingModule, platformBrowserTesting } from "@angular/platform-browser/testing";
import { HxSettingsRegistry } from "@gravionlabs/helix-app";
import { HxMobileShell } from "@gravionlabs/helix-app/workbench";
import { HxButton, HxTooltip } from "@gravionlabs/helix-ui";
import { beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn() }));
vi.mock("@tauri-apps/plugin-dialog", () => ({ open: vi.fn() }));
vi.mock("@tauri-apps/api/app", () => ({ onBackButtonPress: vi.fn(), getVersion: vi.fn() }));
vi.mock("@tauri-apps/plugin-process", () => ({ exit: vi.fn(), relaunch: vi.fn() }));

import { onBackButtonPress } from "@tauri-apps/api/app";
import { exit } from "@tauri-apps/plugin-process";

import { CommandRegistry } from "../../core/commands/command-registry";
import { DocumentService } from "../../core/file/document.service";
import { SettingsPageService } from "../../core/settings/settings-page.service";
import { AppActionsService } from "../../core/shell/app-actions.service";
import { MobileDrawerService } from "../../core/shell/mobile-drawer.service";
import { MobileShellService } from "../../core/shell/mobile-shell.service";
import { TabsService } from "../../core/tabs/tabs.service";
import { TerminalService } from "../../core/terminal/terminal.service";
import { WorkspaceService } from "../../core/workspace/workspace.service";
import { NoteSheetService } from "../note-sheet/note-sheet.service";
import { PhotoInboxService } from "../../core/editor/photo-inbox.service";
import { SyncSheetService } from "../sync-indicator/sync-sheet.service";
import { TabOverviewService } from "../tab-overview/tab-overview.service";
import { MobileShellComponent } from "./mobile-shell.component";

const dir = "src/app/features/mobile-shell";
const css = readFileSync(`${dir}/mobile-shell.component.css`, "utf8");

/** The declarations of the first rule whose selector is exactly `selector`. */
function rule(selector: string): string {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`(?:^|\\n)${escaped} \\{([^}]*)\\}`).exec(css)?.[1] ?? "";
}

/** The shell with its views as empty elements: the test is about the frame, not the views. */
function render(
  path: string | null = "/vault/Projects/Nixe.md",
  vaultRoot: string | null = "/vault",
  initialView: string | null = null,
) {
  const docPath = signal<string | null>(path);
  const view = signal<string | null>(initialView);
  const closeTab = vi.fn(() => {
    view.set(null);
    return true;
  });
  // As the service before the shell: the first page of the desktop.
  const page = signal("appearance");
  const canGoBack = signal(false);
  const docBack = vi.fn(async () => {});
  const dirty = signal(false);
  const flush = vi.fn(async () => {});
  const editor = { settling: Promise.resolve(), handle: { flush, dirty } };
  TestBed.resetTestingModule();
  TestBed.configureTestingModule({
    providers: [
      { provide: DocumentService, useValue: { path: docPath, canGoBack, back: docBack } },
      { provide: WorkspaceService, useValue: { vaultRoot: signal(vaultRoot) } },
      {
        provide: TabsService,
        useValue: {
          showWorkspace: signal(true),
          activeTab: () => ({ view }),
          closeTab,
          panes: () => [{ tabs: [{ editor }] }],
        },
      },
      { provide: SettingsPageService, useValue: { page } },
      {
        provide: HxSettingsRegistry,
        useValue: { resolve: (id: string) => ({ title: id === "sync" ? "Sync" : "Appearance" }) },
      },
      { provide: TerminalService, useValue: { available: signal(false) } },
      { provide: AppActionsService, useValue: { showError: vi.fn(), showToast: vi.fn() } },
    ],
  });
  TestBed.overrideComponent(MobileShellComponent, {
    set: {
      imports: [HxButton, HxMobileShell, HxTooltip],
      schemas: [CUSTOM_ELEMENTS_SCHEMA],
      templateUrl: undefined,
      styleUrl: undefined,
      template: readFileSync(`${dir}/mobile-shell.component.html`, "utf8"),
    },
  });
  const fixture = TestBed.createComponent(MobileShellComponent);
  fixture.detectChanges();
  const el = fixture.nativeElement as HTMLElement;
  return {
    fixture,
    el,
    docPath,
    view,
    page,
    closeTab,
    canGoBack,
    docBack,
    dirty,
    flush,
    drawer: TestBed.inject(MobileDrawerService),
  };
}

const ANDROID = "Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36";
const IPHONE = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)";

/** The shell on a system of `userAgent`, with the back handler it registered, if it did. */
function renderOn(userAgent: string, ...args: Parameters<typeof render>) {
  vi.spyOn(navigator, "userAgent", "get").mockReturnValue(userAgent);
  const unregister = vi.fn(async () => {});
  vi.mocked(onBackButtonPress).mockReset();
  vi.mocked(onBackButtonPress).mockResolvedValue({ unregister } as never);
  vi.mocked(exit).mockReset();
  const shell = render(...args);
  const press = () => vi.mocked(onBackButtonPress).mock.calls[0][0]({ canGoBack: false });
  return { ...shell, unregister, press };
}

describe("MobileShellComponent", () => {
  beforeAll(() => {
    TestBed.initTestEnvironment(BrowserTestingModule, platformBrowserTesting());
  });

  it("is hx-mobile-shell without a bottom bar", () => {
    const { el } = render();
    expect(el.querySelector("hx-mobile-shell")).not.toBeNull();
    expect(el.querySelector("hx-bottom-bar")).toBeNull();
  });

  it("shows the menu button with its own icon and the note title in the top bar", () => {
    const { el, fixture, docPath } = render();
    const bar = el.querySelector("header")!;
    const menu = bar.querySelector(".hx-mobile-shell-menu")!;
    expect(menu.getAttribute("aria-label")).toBe("Menu");
    expect(menu.querySelector("svg.hamburger")).not.toBeNull();
    expect(menu.textContent!.trim()).toBe("");
    const title = bar.querySelector(".hx-mobile-shell-title .title")!;
    expect(title.textContent!.trim()).toBe("Nixe.md");
    expect(rule(".title")).toContain("text-align: center");
    expect(rule(".title")).toContain("text-overflow: ellipsis");
    docPath.set(null);
    fixture.detectChanges();
    expect(title.textContent!.trim()).toBe("");
  });

  it("opens the drawer with the menu button and follows the drawer service", async () => {
    const { el, fixture, drawer } = render();
    const button = el.querySelector<HTMLElement>(".hx-mobile-shell-menu")!;
    expect(button.getAttribute("aria-expanded")).toBe("false");
    button.click();
    fixture.detectChanges();
    await fixture.whenStable();
    expect(drawer.visible()).toBe(true);
    expect(button.getAttribute("aria-expanded")).toBe("true");
    expect(document.querySelector(".hx-mobile-shell-drawer app-mobile-drawer")).not.toBeNull();
    drawer.close();
    fixture.detectChanges();
    expect(button.getAttribute("aria-expanded")).toBe("false");
  });

  it("closes the drawer of the service when the shell closes it", async () => {
    const { fixture, drawer } = render();
    drawer.open();
    drawer.vaultsOpen.set(true);
    fixture.detectChanges();
    await fixture.whenStable();
    document.querySelector<HTMLElement>(".cdk-overlay-backdrop")!.click();
    fixture.detectChanges();
    expect(drawer.visible()).toBe(false);
    expect(drawer.vaultsOpen()).toBe(false);
  });

  it("takes a photo to the inbox from the camera button of the top bar (#1407)", () => {
    const { el, fixture } = render();
    const run = vi.fn();
    TestBed.inject(CommandRegistry).register({
      id: "photo-to-inbox",
      group: "File",
      title: "Photo to inbox",
      run,
    });
    const camera = el.querySelector<HTMLElement>('header button.photo[slot="end"]')!;
    expect(camera.getAttribute("aria-label")).toBe("Photo to inbox");
    camera.click();
    fixture.detectChanges();
    expect(run).toHaveBeenCalledOnce();
  });

  it("offers no camera outside a vault", () => {
    const { el } = render(null, null);
    expect(el.querySelector("button.photo")).toBeNull();
  });

  it("shows the settings as a full-screen page with back (#1407)", () => {
    const { el, fixture, view, closeTab } = render();
    view.set("settings");
    fixture.detectChanges();
    expect(el.querySelector(".hx-mobile-shell-menu")).toBeNull();
    expect(el.querySelector("button.photo")).toBeNull();
    expect(el.querySelector(".title")!.textContent!.trim()).toBe("Settings");
    expect(el.querySelector("app-note-bar")).toBeNull();
    expect(el.querySelector("app-sync-indicator")).toBeNull();
    expect(el.querySelector(".content .main")!.classList).not.toContain("note-bar-room");
    const back = el.querySelector<HTMLElement>('header button.settings-back[slot="start"]')!;
    expect(back.getAttribute("aria-label")).toBe("Back");
    back.click();
    fixture.detectChanges();
    expect(closeTab).toHaveBeenCalledOnce();
    expect(el.querySelector(".hx-mobile-shell-menu")).not.toBeNull();
    expect(el.querySelector(".title")!.textContent!.trim()).toBe("Nixe.md");
    expect(el.querySelector("app-note-bar")).not.toBeNull();
  });

  it("shows the log as a full-screen page that back leaves (#2013)", () => {
    const { el, fixture, view, page, closeTab } = render();
    view.set("log");
    fixture.detectChanges();
    const header = el.querySelector("header")!;
    expect(header.querySelector(".title")!.textContent!.trim()).toBe("Log");
    expect(header.querySelector(".hx-mobile-shell-menu")).toBeNull();
    expect(el.querySelector("app-note-bar")).toBeNull();
    expect(el.querySelector(".main")!.classList.contains("note-bar-room")).toBe(false);
    // A page of the settings stays as it was: back leaves the log, not that page.
    page.set("about");
    header.querySelector<HTMLElement>("button.settings-back")!.click();
    expect(closeTab).toHaveBeenCalledOnce();
    expect(page()).toBe("about");
  });

  it("closes the log on the system back of Android (#2013)", () => {
    const { press, fixture, view, closeTab, docBack } = renderOn(ANDROID);
    view.set("log");
    fixture.detectChanges();
    press();
    expect(closeTab).toHaveBeenCalledOnce();
    expect(docBack).not.toHaveBeenCalled();
  });

  it("starts the settings with their list, whatever page was open before (#1442)", () => {
    const { el, fixture, view, page } = render();
    expect(page()).toBe("");
    view.set("settings");
    fixture.detectChanges();
    expect(el.querySelector(".title")!.textContent!.trim()).toBe("Settings");
  });

  it("keeps the open page when the window narrows while the settings show (#1442)", () => {
    const { el, page } = render(undefined, undefined, "settings");
    expect(page()).toBe("appearance");
    expect(el.querySelector(".title")!.textContent!.trim()).toBe("Appearance");
  });

  it("goes back from a settings page to the list and from the list out (#1442)", () => {
    const { el, fixture, view, page, closeTab } = render();
    view.set("settings");
    page.set("sync");
    fixture.detectChanges();
    const title = () => el.querySelector(".title")!.textContent!.trim();
    expect(title()).toBe("Sync");
    const back = el.querySelector<HTMLElement>("header button.settings-back")!;
    back.click();
    fixture.detectChanges();
    expect(page()).toBe("");
    expect(title()).toBe("Settings");
    expect(closeTab).not.toHaveBeenCalled();
    back.click();
    fixture.detectChanges();
    expect(closeTab).toHaveBeenCalledOnce();
    expect(title()).toBe("Nixe.md");
  });

  /** A finger from the left edge of the shell to the right. */
  function swipeBack(el: HTMLElement): void {
    const shell = el.querySelector("hx-mobile-shell")!;
    const fire = (type: string, clientX: number) =>
      shell.dispatchEvent(
        Object.assign(new Event(type, { bubbles: true }), {
          pointerId: 1,
          pointerType: "touch",
          isPrimary: true,
          clientX,
          clientY: 300,
        }),
      );
    fire("pointerdown", 4);
    fire("pointermove", 100);
    fire("pointerup", 300);
  }

  it("goes back by a swipe from the left edge like by the button (#1460)", () => {
    const { el, fixture, view, page, closeTab } = render();
    view.set("settings");
    page.set("sync");
    fixture.detectChanges();
    swipeBack(el);
    fixture.detectChanges();
    expect(page()).toBe("");
    expect(closeTab).not.toHaveBeenCalled();
    swipeBack(el);
    fixture.detectChanges();
    expect(closeTab).toHaveBeenCalledOnce();
    // Outside the settings there is no back: the edge opens the drawer.
    swipeBack(el);
    expect(closeTab).toHaveBeenCalledOnce();
  });

  it("gives the list of the settings, and no page or note, the large title (#1460)", () => {
    const { el, fixture, view, page } = render();
    const large = () => el.querySelector(".hx-mobile-shell-large-title");
    const content = () => el.querySelector(".content")!;
    expect(large()).toBeNull();
    view.set("settings");
    fixture.detectChanges();
    expect(large()!.textContent!.trim()).toBe("Settings");
    expect(content().classList).toContain("grows");
    expect(rule(".content.grows")).toContain("height: auto");
    page.set("sync");
    fixture.detectChanges();
    expect(large()).toBeNull();
    expect(content().classList).not.toContain("grows");
  });

  it("says that the phone frame shows the app while it lives (#1442)", () => {
    const { fixture } = render();
    const shell = TestBed.inject(MobileShellService);
    expect(shell.active()).toBe(true);
    fixture.destroy();
    expect(shell.active()).toBe(false);
  });

  it("puts the note into the content, the note bar into the bottom slot and the sheets beside", () => {
    const { el } = render();
    expect(
      el.querySelector(".hx-mobile-shell-content .content .main app-workspace"),
    ).not.toBeNull();
    expect(
      el.querySelector(".hx-mobile-shell-bottom .note-bar-anchor app-note-bar"),
    ).not.toBeNull();
    expect(el.querySelector("app-note-sheet")).not.toBeNull();
    expect(el.querySelector('header app-sync-indicator[slot="end"]')).not.toBeNull();
    expect(el.querySelector("app-sync-sheet")).not.toBeNull();
    expect(el.querySelector("app-tab-overview")).not.toBeNull();
    // The anchor takes no room, so the bar floats over the end of the note.
    expect(rule(".note-bar-anchor")).toContain("position: relative");
  });

  it("keeps the room of the note bar free under views that do not pad their own end", () => {
    const { el, fixture, view, docPath } = render();
    const main = el.querySelector(".content .main")!;
    expect(main.classList).not.toContain("note-bar-room");
    view.set("pdf");
    fixture.detectChanges();
    expect(main.classList).toContain("note-bar-room");
    view.set(null);
    docPath.set(null);
    fixture.detectChanges();
    expect(main.classList).toContain("note-bar-room");
    expect(rule(".main.note-bar-room")).toContain(
      "padding-bottom: var(--nixe-note-bar-space, 0px)",
    );
  });

  it("has one main landmark, the one of the Helix shell", () => {
    const { el } = render();
    const mains = el.querySelectorAll('main, [role="main"]');
    expect([...mains].map((main) => main.className)).toEqual(["hx-mobile-shell-content"]);
  });

  it("has no status bar, activity bar, sidebar, right panel or rail", () => {
    const { el } = render();
    for (const tag of [
      "hx-app-shell",
      "app-status-bar",
      "hx-activity-bar",
      "app-toolbar",
      "app-sidebar",
      ".panel",
    ])
      expect(el.querySelector(tag), tag).toBeNull();
  });

  it("takes the system back on Android only, and gives it up when destroyed (#1531)", async () => {
    renderOn(IPHONE);
    expect(onBackButtonPress).not.toHaveBeenCalled();
    const { fixture, unregister } = renderOn(ANDROID);
    expect(onBackButtonPress).toHaveBeenCalledOnce();
    expect(unregister).not.toHaveBeenCalled();
    fixture.destroy();
    await vi.waitFor(() => expect(unregister).toHaveBeenCalledOnce());
  });

  it("closes the sheet of Photo to inbox on back, and keeps the note (#1538)", () => {
    const { press, canGoBack, docBack } = renderOn(ANDROID);
    const photoInbox = TestBed.inject(PhotoInboxService);
    photoInbox.choosing.set(true);
    canGoBack.set(true);
    press();
    expect(photoInbox.choosing()).toBe(false);
    expect(docBack).not.toHaveBeenCalled();
  });

  it("goes back one step per press: drawer, sheets, tab overview, settings page, settings, note, app (#1531)", async () => {
    const shell = renderOn(ANDROID);
    const { press, drawer, view, page, closeTab, canGoBack, docBack, flush } = shell;
    const noteSheet = TestBed.inject(NoteSheetService);
    const syncSheet = TestBed.inject(SyncSheetService);
    const tabOverview = TestBed.inject(TabOverviewService);
    drawer.open();
    noteSheet.open();
    syncSheet.open();
    tabOverview.open();
    view.set("settings");
    page.set("sync");
    canGoBack.set(true);
    const state = () => ({
      drawer: drawer.visible(),
      note: noteSheet.visible(),
      sync: syncSheet.visible(),
      tabs: tabOverview.visible(),
      page: page(),
      settings: view() === "settings",
    });

    const closed = { drawer: false, note: false, sync: false, tabs: false };
    press();
    expect(state()).toEqual({
      ...closed,
      note: true,
      sync: true,
      tabs: true,
      page: "sync",
      settings: true,
    });
    press();
    expect(state()).toEqual({ ...closed, sync: true, tabs: true, page: "sync", settings: true });
    press();
    expect(state()).toEqual({ ...closed, tabs: true, page: "sync", settings: true });
    press();
    expect(state()).toEqual({ ...closed, page: "sync", settings: true });
    press();
    expect(state()).toEqual({ ...closed, page: "", settings: true });
    expect(closeTab).not.toHaveBeenCalled();
    press();
    expect(closeTab).toHaveBeenCalledOnce();
    expect(docBack).not.toHaveBeenCalled();
    press();
    expect(docBack).toHaveBeenCalledOnce();
    expect(exit).not.toHaveBeenCalled();
    canGoBack.set(false);
    press();
    await vi.waitFor(() => expect(exit).toHaveBeenCalledWith(0));
    expect(flush).toHaveBeenCalledOnce();
    expect(docBack).toHaveBeenCalledOnce();
  });

  it("stays in the app while a note cannot be written (#1531)", async () => {
    const { press, dirty, flush } = renderOn(ANDROID);
    dirty.set(true);
    press();
    await vi.waitFor(() => expect(flush).toHaveBeenCalledOnce());
    // Once the note is written the next press ends the app: one call, so the first made none.
    dirty.set(false);
    press();
    await vi.waitFor(() => expect(exit).toHaveBeenCalled());
    expect(exit).toHaveBeenCalledOnce();
  });

  it.each(["image", "base", "epub"])(
    "returns from a %s tab to the note on back, and stays in the app (#1623)",
    (kind) => {
      const { press, fixture, el, view, closeTab, docBack } = renderOn(ANDROID);
      view.set(kind);
      fixture.detectChanges();
      press();
      fixture.detectChanges();
      expect(closeTab).toHaveBeenCalledOnce();
      expect(view()).toBeNull();
      expect(el.querySelector(".title")!.textContent!.trim()).toBe("Nixe.md");
      expect(docBack).not.toHaveBeenCalled();
      expect(exit).not.toHaveBeenCalled();
    },
  );

  it("leaves the safe areas to the shell", () => {
    expect(css).not.toContain("safe-area-inset");
  });
});
