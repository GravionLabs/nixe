// @vitest-environment jsdom
import "@angular/compiler";
import { readFileSync } from "node:fs";
import { Component, EventEmitter, Input, Output, signal } from "@angular/core";
import { TestBed } from "@angular/core/testing";
import { BrowserTestingModule, platformBrowserTesting } from "@angular/platform-browser/testing";
import { setHxPlatform } from "@gravionlabs/helix-app";
import { HxButton, HxTooltip } from "@gravionlabs/helix-ui";
import { beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn() }));
vi.mock("@tauri-apps/plugin-dialog", () => ({ open: vi.fn() }));

import { CommandRegistry } from "../../core/commands/command-registry";
import { DocumentService } from "../../core/file/document.service";
import { GitService } from "../../core/git/git.service";
import { MobileDrawerService } from "../../core/shell/mobile-drawer.service";
import { SettingsService } from "../../core/settings/settings.service";
import { WorkspaceService } from "../../core/workspace/workspace.service";
import { NoteSheetService } from "../note-sheet/note-sheet.service";
import { MobileDrawerComponent } from "./mobile-drawer.component";

/** The sheet of helix is an overlay; the stand-in renders its content while it is visible. */
@Component({
  // oxlint-disable-next-line @angular-eslint/component-selector -- stands in for the helix element
  selector: "hx-drawer",
  template: `@if (visible) {
    <ng-content />
  }`,
})
class StubDrawerComponent {
  @Input() visible = false;
  @Output() visibleChange = new EventEmitter<boolean>();
  @Input() position = "";
  @Input() width = "";
  @Input() panelClass = "";
  @Input() modal: unknown;
  @Input() dismissable: unknown;
  @Input() ariaLabel = "";
}
@Component({ selector: "app-sidebar", template: "tree" })
class StubSidebarComponent {}
@Component({ selector: "app-search", template: "search" })
class StubSearchComponent {}

function render(
  opts: { vaultRoot?: string | null; path?: string | null; repository?: boolean } = {},
) {
  const sync = vi.fn();
  const syncState = signal({ phase: "idle", message: "" });
  const path = signal<string | null>(opts.path === undefined ? "a.md" : opts.path);
  const math = signal(true);
  const cycleTheme = vi.fn();
  const openWithDialog = vi.fn().mockResolvedValue(undefined);
  const openFolderWithDialog = vi.fn().mockResolvedValue(undefined);
  TestBed.resetTestingModule();
  TestBed.configureTestingModule({
    providers: [
      { provide: DocumentService, useValue: { path, openWithDialog } },
      {
        provide: WorkspaceService,
        useValue: {
          vaultRoot: signal(opts.vaultRoot === undefined ? "/vault" : opts.vaultRoot),
          root: signal("/vault"),
          openFolderWithDialog,
        },
      },
      {
        provide: GitService,
        useValue: { status: signal(opts.repository ? {} : null), syncState, sync },
      },
      { provide: SettingsService, useValue: { math, themeMode: signal("dark"), cycleTheme } },
    ],
  });
  TestBed.overrideComponent(MobileDrawerComponent, {
    set: {
      imports: [
        HxButton,
        HxTooltip,
        StubDrawerComponent,
        StubSidebarComponent,
        StubSearchComponent,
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
  return {
    fixture,
    drawer,
    path,
    math,
    cycleTheme,
    openWithDialog,
    openFolderWithDialog,
    sync,
    syncState,
    q,
    click,
    show,
    touch,
  };
}

describe("MobileDrawerComponent", () => {
  beforeAll(() => {
    TestBed.initTestEnvironment(BrowserTestingModule, platformBrowserTesting());
  });

  it("shows nothing while it is closed", () => {
    const r = render();
    expect(r.q(".drawer")).toBeNull();
  });

  it("holds the file tree, the entry to the search and the actions, and no backlinks", () => {
    const r = render();
    r.show();
    expect(r.q("app-sidebar")).not.toBeNull();
    expect(r.q("app-backlinks")).toBeNull();
    expect(r.q(".search-entry")).not.toBeNull();
    expect(
      ["open-file", "open-folder", "latex", "theme"].map((c) => r.q(`.${c}`)?.textContent?.trim()),
    ).toEqual(["Open file", "Open folder", "LaTeX: on", "Theme: dark"]);
  });

  it("leaves out the search outside a vault", () => {
    const r = render({ vaultRoot: null });
    r.show();
    expect(r.q(".search-entry")).toBeNull();
    expect(r.q("app-sidebar")).not.toBeNull();
  });

  it("switches to the search and back", () => {
    const r = render();
    r.show();
    r.click(".search-entry");
    expect(r.q("app-search")).not.toBeNull();
    expect(r.q("app-sidebar")).toBeNull();
    r.click(".search-back");
    expect(r.q("app-sidebar")).not.toBeNull();
  });

  it("closes when a note opens", () => {
    const r = render();
    r.show();
    r.path.set("b.md");
    r.fixture.detectChanges();
    expect(r.drawer.visible()).toBe(false);
  });

  it("toggles LaTeX and cycles the theme", () => {
    const r = render();
    r.show();
    r.click(".latex");
    expect(r.math()).toBe(false);
    r.click(".theme");
    expect(r.cycleTheme).toHaveBeenCalled();
  });

  it("opens a file and a folder and closes", async () => {
    const r = render();
    r.show();
    r.click(".open-file");
    await r.fixture.whenStable();
    expect(r.openWithDialog).toHaveBeenCalled();
    expect(r.drawer.visible()).toBe(false);
    r.show();
    r.click(".open-folder");
    await r.fixture.whenStable();
    expect(r.openFolderWithDialog).toHaveBeenCalled();
  });

  it("reports a failed action and stays open", async () => {
    const r = render();
    r.openWithDialog.mockRejectedValue(new Error("no"));
    const failed = vi.fn();
    r.fixture.componentInstance.failed.subscribe(failed);
    r.show();
    r.click(".open-file");
    await r.fixture.whenStable();
    expect(failed).toHaveBeenCalled();
    expect(r.drawer.visible()).toBe(true);
  });

  it("does not open by a swipe over the note sheet", () => {
    const r = render();
    TestBed.inject(NoteSheetService).open();
    r.touch("touchstart", 5, 100);
    r.touch("touchend", 200, 100);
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

  it("runs the command of the picker from the entry Photo to inbox", () => {
    const r = render();
    const run = vi.fn();
    TestBed.inject(CommandRegistry).register({
      id: "photo-to-inbox",
      group: "File",
      title: "Photo to inbox",
      run,
    });
    r.show();
    expect(r.q(".photo")?.textContent?.trim()).toBe("Photo to inbox");
    r.click(".photo");
    expect(run).toHaveBeenCalledOnce();
  });

  it("offers no photo entry outside a vault", () => {
    const r = render({ vaultRoot: null });
    r.show();
    expect(r.q(".photo")).toBeNull();
  });

  it("syncs the vault on iOS, which has no status bar, and shows the result", () => {
    setHxPlatform("ios");
    try {
      const r = render({ repository: true });
      r.show();
      r.click(".sync");
      expect(r.sync).toHaveBeenCalledOnce();
      r.syncState.set({ phase: "syncing", message: "Syncing…" });
      r.fixture.detectChanges();
      expect(r.q(".sync-result")?.textContent).toContain("Syncing…");
      expect((r.q(".sync") as HTMLButtonElement).disabled).toBe(true);
    } finally {
      document.documentElement.removeAttribute("data-platform");
    }
  });

  it("offers no sync on iOS without a repository", () => {
    setHxPlatform("ios");
    try {
      const r = render();
      r.show();
      expect(r.q(".sync")).toBeNull();
    } finally {
      document.documentElement.removeAttribute("data-platform");
    }
  });

  it("leaves the sync to the status bar where there is one", () => {
    const r = render({ repository: true });
    r.show();
    expect(r.q(".sync")).toBeNull();
  });

  it("offers no folder picker on iOS", () => {
    const desktop = render();
    desktop.show();
    expect(desktop.q(".open-folder")).not.toBeNull();
    vi.spyOn(navigator, "userAgent", "get").mockReturnValue("Mozilla/5.0 (iPhone)");
    const ios = render();
    ios.show();
    expect(ios.q(".open-file")).not.toBeNull();
    expect(ios.q(".open-folder")).toBeNull();
    vi.restoreAllMocks();
  });
});
