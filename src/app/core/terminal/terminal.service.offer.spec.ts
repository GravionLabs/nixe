// @vitest-environment jsdom
import "@angular/compiler";
import { signal } from "@angular/core";
import { TestBed } from "@angular/core/testing";
import { BrowserTestingModule, platformBrowserTesting } from "@angular/platform-browser/testing";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

/** The native question of the core before it turns the terminal on. */
const ask = vi.fn<() => Promise<boolean>>();
const platform = vi.hoisted(() => ({ kind: "desktop" }));
vi.mock("@gravionlabs/helix-app", () => ({
  getHxPlatform: () => platform.kind,
  getHxPlatformKind: (p: string) => p,
}));

import { SettingsService } from "../settings/settings.service";
import { WorkspaceService } from "../workspace/workspace.service";
import { TerminalBackend } from "./terminal-backend";
import { TerminalService } from "./terminal.service";

describe("TerminalService offer", () => {
  const terminalEnabled = signal(false);
  const terminalConfirmed = signal(false);
  const terminalVisible = signal(false);
  const vaultRoot = signal<string | null>("/v");
  const backend = {
    installedPresets: vi.fn<(ids: readonly string[]) => Promise<string[]>>(),
    checkPreset: vi.fn<(id: string) => Promise<void>>(),
    checkSkill: vi.fn<() => Promise<void>>(),
    isEnabled: vi.fn<() => Promise<boolean>>(),
    setEnabled: vi.fn<(enabled: boolean) => Promise<boolean>>(),
  };

  beforeAll(() => TestBed.initTestEnvironment(BrowserTestingModule, platformBrowserTesting()));

  function create(kind = "desktop"): TerminalService {
    platform.kind = kind;
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      providers: [
        {
          provide: SettingsService,
          useValue: {
            terminalEnabled,
            terminalConfirmed,
            terminalVisible,
            terminalMainAgent: signal("claude"),
            terminalOpenWith: signal("agent"),
            save: vi.fn<() => Promise<void>>().mockResolvedValue(undefined),
          },
        },
        { provide: WorkspaceService, useValue: { vaultRoot } },
        { provide: TerminalBackend, useValue: backend },
      ],
    });
    return TestBed.inject(TerminalService);
  }

  beforeEach(() => {
    terminalEnabled.set(false);
    terminalConfirmed.set(false);
    terminalVisible.set(false);
    vaultRoot.set("/v");
    ask.mockReset();
    backend.installedPresets.mockReset().mockResolvedValue([]);
    backend.isEnabled.mockReset().mockResolvedValue(true);
    backend.setEnabled.mockReset().mockImplementation(async (on) => on && (await ask()));
    backend.checkPreset.mockReset().mockResolvedValue(undefined);
    backend.checkSkill.mockReset().mockResolvedValue(undefined);
  });

  it("is offered with a vault, also while the terminal is off", () => {
    const service = create();
    expect(service.offered()).toBe(true);
    terminalEnabled.set(true);
    expect(service.offered()).toBe(true);
    vaultRoot.set(null);
    expect(service.offered()).toBe(false);
    expect(create("mobile").offered()).toBe(false);
  });

  it("asks to enable a terminal that is off, and shows the panel after yes", async () => {
    ask.mockResolvedValue(true);
    const service = create();
    service.toggle();
    await vi.waitFor(() => expect(terminalVisible()).toBe(true));
    expect(ask).toHaveBeenCalledTimes(1);
    expect(terminalEnabled()).toBe(true);
    expect(service.open()).toBe(true);
  });
});
