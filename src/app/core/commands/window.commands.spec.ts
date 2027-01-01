// @vitest-environment jsdom
import "@angular/compiler";
import { TestBed } from "@angular/core/testing";
import { HxReleaseNotesService } from "@gravionlabs/helix-app";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { DocumentService } from "../file/document.service";
import { LogActionsService } from "../log/log-actions.service";
import { SettingsService } from "../settings/settings.service";
import { AppActionsService } from "../shell/app-actions.service";
import { TabsService } from "../tabs/tabs.service";
import { PaletteService } from "./palette.service";
import { windowCommands } from "./window.commands";

describe("the window commands", () => {
  const width = window.innerWidth;
  const show = vi.fn();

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
      ]
        .map((token): { provide: unknown; useValue: object } => ({ provide: token, useValue: {} }))
        .concat({ provide: HxReleaseNotesService, useValue: { show } }),
    });
  });

  afterEach(() => {
    window.innerWidth = width;
  });

  it("opens the release notes with Show release notes (#2212)", () => {
    const command = TestBed.runInInjectionContext(windowCommands).find(
      (c) => c.id === "show-release-notes",
    )!;
    void command.run();
    expect(show).toHaveBeenCalledExactlyOnceWith();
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
