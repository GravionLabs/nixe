// @vitest-environment jsdom
// The log actions of the About page as `SettingsPageService` registers it (#2013).
import "@angular/compiler";
import { signal } from "@angular/core";
import { TestBed } from "@angular/core/testing";
import { BrowserTestingModule, platformBrowserTesting } from "@angular/platform-browser/testing";
import { provideHxAppInfo, HxSettingsRegistry, provideHxSettings } from "@gravionlabs/helix-app";
import type { HxSettingItem } from "@gravionlabs/helix-app";
import { provideHxTheme } from "@gravionlabs/helix-ui";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { LogActionsService } from "../log/log-actions.service";
import { MobileShellService } from "../shell/mobile-shell.service";
import { WorkspaceService } from "../workspace/workspace.service";
import { SettingsPageService } from "./settings-page.service";
import { HX_SETTINGS_OPTIONS } from "./settings-options";

describe("settings page: log", () => {
  beforeAll(() => TestBed.initTestEnvironment(BrowserTestingModule, platformBrowserTesting()));

  beforeEach(() => {
    window.matchMedia = (() => ({
      matches: false,
      addEventListener: () => undefined,
    })) as unknown as typeof window.matchMedia;
    localStorage.clear();
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      providers: [
        {
          provide: WorkspaceService,
          useValue: { vaultRoot: signal(null), inboxRole: signal(null) },
        },
        provideHxAppInfo({ version: "1.4.0" }),
        provideHxTheme({ storageKey: null }),
        provideHxSettings(HX_SETTINGS_OPTIONS),
      ],
    });
    TestBed.inject(SettingsPageService);
  });

  const item = (id: string): HxSettingItem | undefined =>
    TestBed.inject(HxSettingsRegistry)
      .groups()
      .flatMap((group) => group.pages)
      .flatMap((page) => page.sections())
      .flatMap((section) => section.items)
      .find((i) => i.id === id);

  it("offers the log actions in About while the phone shell shows", () => {
    const logs = TestBed.inject(LogActionsService);
    logs.folder.set("/logs");
    const show = vi.spyOn(logs, "show").mockImplementation(() => {});
    const copy = vi.spyOn(logs, "copy").mockResolvedValue();
    expect(item("show-log")).toBeUndefined();

    TestBed.inject(MobileShellService).active.set(true);
    expect(item("log-folder")).toBeUndefined();
    for (const id of ["show-log", "copy-log"]) {
      const action = item(id)!;
      if (action.kind !== "action") throw new Error("action expected");
      void action.run();
    }
    expect(show).toHaveBeenCalledOnce();
    expect(copy).toHaveBeenCalledOnce();
  });
});
