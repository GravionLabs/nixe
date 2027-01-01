// @vitest-environment jsdom
import "@angular/compiler";
import { signal, type TemplateRef } from "@angular/core";
import { TestBed } from "@angular/core/testing";
import {
  HxReleaseNotesService,
  HxSettingsRegistry,
  provideHxSettings,
} from "@gravionlabs/helix-app";
import { provideHxTheme } from "@gravionlabs/helix-ui";
import { describe, expect, it, vi } from "vitest";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn(async () => undefined) }));

import { WorkspaceService } from "../workspace/workspace.service";
import { HX_SETTINGS_OPTIONS } from "./settings-options";
import { SettingsPageService } from "./settings-page.service";
import type { SettingRowTemplates } from "./setting-rows";

describe("the About page of the settings (#2212)", () => {
  it("opens the release notes of helix", () => {
    window.matchMedia = (() => ({
      matches: false,
      addEventListener: () => undefined,
    })) as unknown as typeof window.matchMedia;
    const show = vi.fn(async () => undefined);
    TestBed.configureTestingModule({
      providers: [
        {
          provide: WorkspaceService,
          useValue: { vaultRoot: signal(null), inboxRole: signal(null) },
        },
        { provide: HxReleaseNotesService, useValue: { show } },
        provideHxTheme({ storageKey: null }),
        provideHxSettings(HX_SETTINGS_OPTIONS),
      ],
    });
    const row = {} as TemplateRef<unknown>;
    TestBed.inject(SettingsPageService).useRows({
      shortcut: row,
      token: row,
      locations: row,
      toolbar: row,
      unmapped: row,
    } as unknown as SettingRowTemplates);

    const entry = TestBed.inject(HxSettingsRegistry)
      .groups()
      .flatMap((g) => g.pages)
      .find((p) => p.id === "about")!
      .sections()
      .flatMap((s) => s.items)
      .find((i) => i.id === "release-notes")!;
    (entry as unknown as { run(): void }).run();

    expect(show).toHaveBeenCalledExactlyOnceWith();
  });
});
