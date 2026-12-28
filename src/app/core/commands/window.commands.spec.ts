// @vitest-environment jsdom
import "@angular/compiler";
import { TestBed } from "@angular/core/testing";
import { BrowserTestingModule, platformBrowserTesting } from "@angular/platform-browser/testing";
import { afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { DocumentService } from "../file/document.service";
import { LogActionsService } from "../log/log-actions.service";
import { SettingsService } from "../settings/settings.service";
import { AppActionsService } from "../shell/app-actions.service";
import { TabsService } from "../tabs/tabs.service";
import { ReleaseNotesService } from "../updater/release-notes.service";
import { PaletteService } from "./palette.service";
import { windowCommands } from "./window.commands";

describe("the window commands", () => {
  const width = window.innerWidth;

  beforeAll(() => TestBed.initTestEnvironment(BrowserTestingModule, platformBrowserTesting()));

  beforeEach(() => {
    TestBed.resetTestingModule();
    // The commands only capture the services; none of them runs here.
    TestBed.configureTestingModule({
      providers: [
        PaletteService,
        DocumentService,
        TabsService,
        SettingsService,
        LogActionsService,
        AppActionsService,
        ReleaseNotesService,
      ].map((token) => ({ provide: token, useValue: {} })),
    });
  });

  afterEach(() => {
    window.innerWidth = width;
  });

  it("offers Reveal log folder on the desktop only (#2013)", () => {
    const reveal = () =>
      TestBed.runInInjectionContext(windowCommands).find((c) => c.id === "reveal-log-folder")!;
    window.innerWidth = 1200;
    expect(reveal().when!()).toBe(true);
    window.innerWidth = 390;
    expect(reveal().when!()).toBe(false);
  });
});
