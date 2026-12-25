// @vitest-environment jsdom
import "@angular/compiler";
import { readFileSync } from "node:fs";
import { CUSTOM_ELEMENTS_SCHEMA, signal } from "@angular/core";
import { TestBed } from "@angular/core/testing";
import { BrowserTestingModule, platformBrowserTesting } from "@angular/platform-browser/testing";
import { HxPaletteButton } from "@gravionlabs/helix-app";
import { HxActivityBar, HxAppShell } from "@gravionlabs/helix-app/workbench";
import { beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn() }));

import { PaletteService } from "../../core/commands/palette.service";
import { ShortcutService } from "../../core/commands/shortcut.service";
import { DocumentService } from "../../core/file/document.service";
import { SettingsService } from "../../core/settings/settings.service";
import { AppActionsService } from "../../core/shell/app-actions.service";
import { AppEventsService } from "../../core/shell/app-events.service";
import { PanelStateService } from "../../core/shell/panel-state.service";
import { ShellService } from "../../core/shell/shell.service";
import { TabsService } from "../../core/tabs/tabs.service";
import { TerminalService } from "../../core/terminal/terminal.service";
import { NavIconDirective } from "../../nav-icon.directive";
import { DesktopShellComponent } from "./desktop-shell.component";

/** The shell with its views as empty elements: the test is about the frame, not the views. */
function render(platform = "mac") {
  const visible = signal(false);
  const open = vi.fn((_query?: string) => visible.set(true));
  TestBed.resetTestingModule();
  TestBed.configureTestingModule({
    providers: [
      { provide: PaletteService, useValue: { visible, open } },
      {
        provide: ShortcutService,
        useValue: { platform, bindings: signal({ "command-palette": "Mod+P" }) },
      },
      { provide: DocumentService, useValue: { path: signal(null) } },
      {
        provide: SettingsService,
        useValue: {
          sidebarWidth: signal(240),
          sidebarVisible: signal(true),
          panelWidth: signal(300),
        },
      },
      { provide: TerminalService, useValue: { available: signal(false) } },
      { provide: TabsService, useValue: { showWorkspace: signal(false) } },
      {
        provide: ShellService,
        useValue: {
          items: signal([]),
          shownView: signal(null),
          activeView: signal(null),
          shownPluginView: signal(null),
        },
      },
      { provide: AppActionsService, useValue: {} },
      { provide: AppEventsService, useValue: { windowWidth: signal(1200) } },
      {
        provide: PanelStateService,
        useValue: {
          views: signal([]),
          showPanel: signal(false),
          showRail: signal(false),
          panelTab: signal("outline"),
        },
      },
    ],
  });
  TestBed.overrideComponent(DesktopShellComponent, {
    set: {
      imports: [HxActivityBar, HxAppShell, HxPaletteButton, NavIconDirective],
      schemas: [CUSTOM_ELEMENTS_SCHEMA],
      templateUrl: undefined,
      styleUrl: undefined,
      template: readFileSync("src/app/features/desktop-shell/desktop-shell.component.html", "utf8"),
    },
  });
  const fixture = TestBed.createComponent(DesktopShellComponent);
  fixture.detectChanges();
  const button = (fixture.nativeElement as HTMLElement).querySelector<HTMLButtonElement>(
    "hx-palette-button button",
  );
  return { fixture, button, visible, open };
}

describe("DesktopShellComponent palette button", () => {
  beforeAll(() => {
    TestBed.initTestEnvironment(BrowserTestingModule, platformBrowserTesting());
  });

  it("shows the app icon under the activity bar with the name and the shortcut", () => {
    const { fixture, button } = render();
    const root = fixture.nativeElement as HTMLElement;

    expect(button?.getAttribute("aria-label")).toBe("Command palette");
    expect(button?.getAttribute("aria-keyshortcuts")).toBe("Meta+P");
    expect(button?.querySelector("img")?.getAttribute("src")).toBe("brand/icon.png");
    const column = root.querySelector(".activity");
    expect(column?.querySelector("hx-activity-bar")).not.toBeNull();
    expect(column?.lastElementChild?.contains(button)).toBe(true);
  });

  it("names the shortcut for the platform", () => {
    const { button } = render("windows");

    expect(button?.getAttribute("aria-keyshortcuts")).toBe("Control+P");
  });

  it("has one main landmark, the one of the Helix shell", () => {
    const { fixture } = render();
    const mains = (fixture.nativeElement as HTMLElement).querySelectorAll('main, [role="main"]');

    expect([...mains].map((main) => main.className)).toEqual(["hx-app-shell-content"]);
  });

  it("opens the palette on a click", () => {
    const { button, visible, open } = render();

    button?.click();

    expect(open).toHaveBeenCalledWith(">");
    expect(visible()).toBe(true);
  });

  it("opens the palette on Enter", () => {
    const { button, visible } = render();

    button?.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));

    expect(visible()).toBe(true);
  });
});
