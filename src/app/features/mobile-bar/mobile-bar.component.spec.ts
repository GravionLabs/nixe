// @vitest-environment jsdom
import "@angular/compiler";
import { readFileSync } from "node:fs";
import { signal } from "@angular/core";
import { TestBed } from "@angular/core/testing";
import { BrowserTestingModule, platformBrowserTesting } from "@angular/platform-browser/testing";
import { beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn() }));
vi.mock("@tauri-apps/plugin-dialog", () => ({ open: vi.fn() }));

import { DocumentService } from "../../core/file/document.service";
import { SettingsService } from "../../core/settings/settings.service";
import { MobileDrawerService } from "../../core/shell/mobile-drawer.service";
import { MobileBarComponent } from "./mobile-bar.component";

function render() {
  const back = vi.fn();
  const forward = vi.fn();
  const zoom = signal(150);
  const zoomIn = vi.fn();
  const zoomOut = vi.fn();
  const resetZoom = vi.fn();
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
        },
      },
      {
        provide: SettingsService,
        useValue: {
          zoom,
          zoomIn,
          zoomOut,
          resetZoom,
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
  fixture.detectChanges();
  const el = fixture.nativeElement as HTMLElement;
  const q = (s: string) => el.querySelector<HTMLElement>(s);
  const click = (s: string) => {
    q(s)!.click();
    fixture.detectChanges();
  };
  const drawer = TestBed.inject(MobileDrawerService);
  return {
    drawer,
    fixture,
    q,
    click,
    back,
    forward,
    zoom,
    zoomIn,
    zoomOut,
    resetZoom,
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

  it("has a hamburger button that toggles the drawer", () => {
    const r = render();
    expect(r.q(".menu-button")!.getAttribute("aria-haspopup")).toBe("dialog");
    expect(r.q(".menu-button")!.getAttribute("aria-expanded")).toBe("false");
    r.click(".menu-button");
    expect(r.drawer.visible()).toBe(true);
    expect(r.q(".menu-button")!.getAttribute("aria-expanded")).toBe("true");
    r.click(".menu-button");
    expect(r.drawer.visible()).toBe(false);
  });
});
