// @vitest-environment jsdom
import "@angular/compiler";
import { readFileSync } from "node:fs";
import { Component, EventEmitter, Input, Output, signal } from "@angular/core";
import { TestBed } from "@angular/core/testing";
import { BrowserTestingModule, platformBrowserTesting } from "@angular/platform-browser/testing";
import { HxButton, HxFileUpload, HxTooltip } from "@gravionlabs/helix-ui";
import { beforeAll, describe, expect, it, vi } from "vitest";

const saveToInbox = vi.hoisted(() => vi.fn());
vi.mock("../../core/file/backend", () => ({ backend: { saveToInbox } }));
vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn() }));
vi.mock("@tauri-apps/plugin-dialog", () => ({ open: vi.fn() }));

import { DocumentService } from "../../core/file/document.service";
import { MobileDrawerService } from "../../core/shell/mobile-drawer.service";
import { SettingsService } from "../../core/settings/settings.service";
import { WorkspaceService } from "../../core/workspace/workspace.service";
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
@Component({ selector: "app-backlinks", template: "backlinks" })
class StubBacklinksComponent {}

function render(opts: { vaultRoot?: string | null; path?: string | null } = {}) {
  const path = signal<string | null>(opts.path === undefined ? "a.md" : opts.path);
  const math = signal(true);
  const cycleTheme = vi.fn();
  const openWithDialog = vi.fn().mockResolvedValue(undefined);
  const openFolderWithDialog = vi.fn().mockResolvedValue(undefined);
  const reloadTree = vi.fn().mockResolvedValue(undefined);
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
          reloadTree,
        },
      },
      { provide: SettingsService, useValue: { math, themeMode: signal("dark"), cycleTheme } },
    ],
  });
  TestBed.overrideComponent(MobileDrawerComponent, {
    set: {
      imports: [
        HxButton,
        HxFileUpload,
        HxTooltip,
        StubDrawerComponent,
        StubSidebarComponent,
        StubSearchComponent,
        StubBacklinksComponent,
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
    reloadTree,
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

  it("holds the file tree, the entry to the search, the backlinks and the actions", () => {
    const r = render();
    r.show();
    expect(r.q("app-sidebar")).not.toBeNull();
    expect(r.q("app-backlinks")).not.toBeNull();
    expect(r.q(".search-entry")).not.toBeNull();
    expect(
      ["open-file", "open-folder", "latex", "theme"].map((c) => r.q(`.${c}`)?.textContent?.trim()),
    ).toEqual(["Open file", "Open folder", "LaTeX: on", "Theme: dark"]);
  });

  it("leaves out the search and the backlinks outside a vault", () => {
    const r = render({ vaultRoot: null });
    r.show();
    expect(r.q(".search-entry")).toBeNull();
    expect(r.q("app-backlinks")).toBeNull();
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

  it("opens on a swipe from the left edge and closes on a swipe to the left", () => {
    const r = render();
    r.touch("touchstart", 4, 300);
    r.touch("touchend", 180, 300);
    expect(r.drawer.visible()).toBe(true);
    r.touch("touchstart", 250, 300);
    r.touch("touchend", 80, 300);
    expect(r.drawer.visible()).toBe(false);
  });

  /** A choice in the system picker: the input of the upload component changes. */
  const pick = (el: HTMLElement, names: string[]) => {
    const input = el.querySelector<HTMLInputElement>("input[type=file]")!;
    const files = names.map((name) => {
      const file = new File([name], name, { type: "image/jpeg" });
      file.arrayBuffer = () => Promise.resolve(new TextEncoder().encode(name).buffer);
      return file;
    });
    Object.defineProperty(input, "files", { value: files, configurable: true });
    input.dispatchEvent(new Event("change"));
  };

  it("opens the system picker for several photos from the entry Photo to inbox", () => {
    const r = render();
    r.show();
    expect(r.q(".photo")?.textContent?.trim()).toBe("Photo to inbox");
    const input = r.q("input[type=file]") as HTMLInputElement;
    expect([input.accept, input.multiple]).toEqual(["image/*", true]);
    const opened = vi.spyOn(input, "click").mockImplementation(() => undefined);
    r.click(".photo");
    expect(opened).toHaveBeenCalledOnce();
  });

  it("offers no photo entry outside a vault", () => {
    const r = render({ vaultRoot: null });
    r.show();
    expect(r.q(".photo")).toBeNull();
  });

  it("saves every picked photo into the inbox and says how many arrived", async () => {
    saveToInbox.mockReset().mockResolvedValue({ paths: ["Inbox/p.jpg"], warning: null });
    const r = render();
    const warned = vi.fn();
    const failed = vi.fn();
    r.fixture.componentInstance.warned.subscribe(warned);
    r.fixture.componentInstance.failed.subscribe(failed);
    r.show();
    pick(r.fixture.nativeElement, ["IMG_1.jpg", "IMG_2.jpg"]);
    await vi.waitFor(() => expect(r.reloadTree).toHaveBeenCalled());
    expect(saveToInbox).toHaveBeenCalledTimes(2);
    for (const [name] of saveToInbox.mock.calls) expect(name).toMatch(/^Photo \d{14}\.jpg$/u);
    expect(saveToInbox.mock.calls[0]![1]).toEqual(
      Array.from(new TextEncoder().encode("IMG_1.jpg")),
    );
    expect(warned).toHaveBeenCalledWith("2 photos saved to the inbox");
    expect(failed).not.toHaveBeenCalled();
    expect(r.drawer.visible()).toBe(false);
  });

  it("names a photo that was kept as it is, and counts it", async () => {
    saveToInbox.mockReset().mockResolvedValue({ paths: ["Inbox/p.jpg"], warning: "no decoder" });
    const r = render();
    const warned = vi.fn();
    const failed = vi.fn();
    r.fixture.componentInstance.warned.subscribe(warned);
    r.fixture.componentInstance.failed.subscribe(failed);
    pick(r.fixture.nativeElement, ["IMG_1.jpg"]);
    await vi.waitFor(() => expect(r.reloadTree).toHaveBeenCalled());
    expect(failed).toHaveBeenCalledWith("p.jpg was not shrunk and is kept as it is: no decoder");
    expect(warned).toHaveBeenCalledWith("1 photo saved to the inbox");
  });

  it("reports a failed save and counts the photos that arrived", async () => {
    saveToInbox
      .mockReset()
      .mockResolvedValueOnce({ paths: ["Inbox/p.jpg"], warning: null })
      .mockRejectedValueOnce(new Error("disk full"));
    const r = render();
    const warned = vi.fn();
    const failed = vi.fn();
    r.fixture.componentInstance.warned.subscribe(warned);
    r.fixture.componentInstance.failed.subscribe(failed);
    pick(r.fixture.nativeElement, ["IMG_1.jpg", "IMG_2.jpg", "IMG_3.jpg"]);
    await vi.waitFor(() => expect(r.reloadTree).toHaveBeenCalled());
    expect(failed).toHaveBeenCalledWith("Saving the photo failed: disk full");
    expect(warned).toHaveBeenCalledWith("1 photo saved to the inbox");
    expect(saveToInbox).toHaveBeenCalledTimes(2);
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
