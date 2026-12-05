// @vitest-environment jsdom
import "@angular/compiler";
import { readFileSync } from "node:fs";
import { signal } from "@angular/core";
import { TestBed } from "@angular/core/testing";
import { BrowserTestingModule, platformBrowserTesting } from "@angular/platform-browser/testing";
import type { HxMenuItem, HxMenuItemCommandEvent } from "@gravionlabs/helix-ui";
import { beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn() }));
vi.mock("@tauri-apps/plugin-dialog", () => ({ open: vi.fn() }));

import { DocumentService } from "../../core/file/document.service";
import { SettingsService } from "../../core/settings/settings.service";
import { WorkspaceService } from "../../core/workspace/workspace.service";
import { MobileBarComponent } from "./mobile-bar.component";

function render(opts: { openFile?: () => Promise<void> } = {}) {
  const back = vi.fn();
  const forward = vi.fn();
  const openWithDialog = vi.fn(opts.openFile ?? (() => Promise.resolve()));
  const openFolderWithDialog = vi.fn().mockResolvedValue(undefined);
  const zoom = signal(150);
  const math = signal(true);
  const zoomIn = vi.fn();
  const zoomOut = vi.fn();
  const resetZoom = vi.fn();
  const cycleTheme = vi.fn();
  TestBed.resetTestingModule();
  TestBed.configureTestingModule({
    providers: [
      {
        provide: DocumentService,
        useValue: {
          canGoBack: signal(true),
          canGoForward: signal(false),
          back,
          forward,
          openWithDialog,
        },
      },
      { provide: WorkspaceService, useValue: { openFolderWithDialog } },
      {
        provide: SettingsService,
        useValue: {
          zoom,
          math,
          themeMode: signal("dark"),
          zoomIn,
          zoomOut,
          resetZoom,
          cycleTheme,
        },
      },
    ],
  });
  TestBed.overrideComponent(MobileBarComponent, {
    set: {
      templateUrl: undefined,
      styleUrl: undefined,
      template: readFileSync("src/app/features/mobile-bar/mobile-bar.component.html", "utf8"),
    },
  });
  const fixture = TestBed.createComponent(MobileBarComponent);
  const failed = vi.fn();
  fixture.componentInstance.failed.subscribe(failed);
  fixture.detectChanges();
  const el = fixture.nativeElement as HTMLElement;
  const q = (s: string) => el.querySelector<HTMLElement>(s);
  const click = (s: string) => {
    q(s)!.click();
    fixture.detectChanges();
  };
  const items = () => (fixture.componentInstance as unknown as { items(): HxMenuItem[] }).items();
  const run = (index: number) => items()[index]!.command!({} as HxMenuItemCommandEvent);
  return {
    items,
    run,
    fixture,
    q,
    click,
    back,
    forward,
    zoom,
    math,
    zoomIn,
    zoomOut,
    resetZoom,
    cycleTheme,
    openWithDialog,
    openFolderWithDialog,
    failed,
  };
}

describe("MobileBarComponent", () => {
  beforeAll(() => {
    TestBed.initTestEnvironment(BrowserTestingModule, platformBrowserTesting());
  });

  it("shows the zoom level and runs the navigation and zoom actions", () => {
    const r = render();
    expect(r.q(".zoom-level")!.textContent).toContain("150%");
    // The level is a visible label: the accessible name keeps it and no tooltip repeats it.
    const level = r.q(".zoom-level")!;
    expect(level.getAttribute("aria-label")).toBe("Reset zoom (150%)");
    r.zoom.set(120);
    r.fixture.detectChanges();
    expect(level.getAttribute("aria-label")).toBe("Reset zoom (120%)");
    expect(r.q(".zoom-level")!.hasAttribute("hx-tooltip")).toBe(false);
    r.click(".back");
    r.click(".zoom-out");
    r.click(".zoom-in");
    r.click(".zoom-level");
    expect(r.back).toHaveBeenCalled();
    expect(r.zoomOut).toHaveBeenCalled();
    expect(r.zoomIn).toHaveBeenCalled();
    expect(r.resetZoom).toHaveBeenCalled();
  });

  it("gives every icon-only button a tooltip and hides its icon from assistive technology", () => {
    const r = render();
    const buttons = Array.from(
      r.fixture.nativeElement.querySelectorAll("button[iconOnly]"),
    ) as HTMLElement[];
    expect(buttons).toHaveLength(5);
    for (const b of buttons) {
      expect(b.getAttribute("hx-tooltip")).toBe(b.getAttribute("aria-label"));
      expect(b.querySelector("svg")!.getAttribute("aria-hidden")).toBe("true");
    }
  });

  it("asks for the safe areas with viewport-fit=cover", () => {
    expect(readFileSync("src/index.html", "utf8")).toContain("viewport-fit=cover");
  });

  it("disables forward when there is nothing to go forward to", () => {
    const r = render();
    expect((r.q(".forward") as HTMLButtonElement).disabled).toBe(true);
    expect((r.q(".back") as HTMLButtonElement).disabled).toBe(false);
  });

  it("has a hamburger button that opens a popup menu", () => {
    const r = render();
    expect(r.q(".menu-button")!.getAttribute("aria-haspopup")).toBe("menu");
    expect(r.q("hx-menu")).not.toBeNull();
  });

  it("offers open file, open folder, LaTeX and theme", () => {
    const r = render();
    expect(r.items().map((i) => i.label)).toEqual([
      "Open file",
      "Open folder",
      "LaTeX: on",
      "Theme: dark",
    ]);
  });

  it("opens a file and a folder", async () => {
    const r = render();
    r.run(0);
    r.run(1);
    await r.fixture.whenStable();
    expect(r.openWithDialog).toHaveBeenCalled();
    expect(r.openFolderWithDialog).toHaveBeenCalled();
  });

  it("toggles LaTeX and cycles the theme", () => {
    const r = render();
    r.run(2);
    expect(r.math()).toBe(false);
    r.run(3);
    expect(r.cycleTheme).toHaveBeenCalled();
  });

  it("reports a failed action", async () => {
    const r = render({ openFile: () => Promise.reject(new Error("no")) });
    r.run(0);
    await r.fixture.whenStable();
    expect(r.failed).toHaveBeenCalled();
  });
});
