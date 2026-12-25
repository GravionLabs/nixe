// @vitest-environment jsdom
import "@angular/compiler";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { CUSTOM_ELEMENTS_SCHEMA, signal } from "@angular/core";
import { clearTranslations, loadTranslations } from "@angular/localize";
import { TestBed } from "@angular/core/testing";
import { BrowserTestingModule, platformBrowserTesting } from "@angular/platform-browser/testing";
import { HxAppShell } from "@gravionlabs/helix-app/workbench";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn() }));

import { PaletteService } from "../../core/commands/palette.service";
import { ShortcutService } from "../../core/commands/shortcut.service";
import { DocumentService } from "../../core/file/document.service";
import { parseTranslations } from "../../core/i18n/language";
import { SettingsService } from "../../core/settings/settings.service";
import { AppActionsService } from "../../core/shell/app-actions.service";
import { AppEventsService } from "../../core/shell/app-events.service";
import { PanelStateService } from "../../core/shell/panel-state.service";
import { ShellService } from "../../core/shell/shell.service";
import { TabsService } from "../../core/tabs/tabs.service";
import { TerminalService } from "../../core/terminal/terminal.service";
import { DesktopShellComponent } from "./desktop-shell.component";

const read = (path: string) => readFileSync(resolve(__dirname, path), "utf8");

/** The frame started with the real German translation file; the views are empty elements. */
describe("DesktopShellComponent in German", () => {
  beforeAll(() => {
    const translations = parseTranslations(JSON.parse(read("../../../locale/messages.de.json")));
    if (translations === null) throw new Error("messages.de.json has no translations");
    loadTranslations(translations);
    TestBed.initTestEnvironment(BrowserTestingModule, platformBrowserTesting());
  });

  afterAll(() => clearTranslations());

  it("names the resizer of the sidebar in German", () => {
    TestBed.configureTestingModule({
      providers: [
        { provide: PaletteService, useValue: { visible: signal(false) } },
        {
          provide: ShortcutService,
          useValue: { platform: "mac", bindings: signal({}) },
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
            shownView: signal("files"),
            activeView: signal("files"),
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
        imports: [HxAppShell],
        schemas: [CUSTOM_ELEMENTS_SCHEMA],
        templateUrl: undefined,
        styleUrl: undefined,
        template: read("./desktop-shell.component.html"),
      },
    });
    const fixture = TestBed.createComponent(DesktopShellComponent);
    fixture.detectChanges();
    const resizer = (fixture.nativeElement as HTMLElement).querySelector(".hx-app-shell-resizer")!;
    expect(resizer.outerHTML).toContain("Größe der Seitenleiste ändern");
    expect(resizer.outerHTML).not.toContain("Resize sidebar");
  });
});
