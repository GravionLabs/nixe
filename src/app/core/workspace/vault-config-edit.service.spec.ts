// @vitest-environment jsdom
import "@angular/compiler";
import { signal } from "@angular/core";
import { TestBed } from "@angular/core/testing";
import { BrowserTestingModule, platformBrowserTesting } from "@angular/platform-browser/testing";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));

import { backend } from "../file/backend";
import { IndexService } from "../index/index.service";
import { SettingsPageService } from "../settings/settings-page.service";
import { VaultConfigEditService } from "./vault-config-edit.service";
import { VaultOpsService } from "./vault-ops.service";
import { WorkspaceService } from "./workspace.service";

const FILE = '{\n  "folders": {\n    "areas": "Areas"\n  }\n}\n';

describe("VaultConfigEditService", () => {
  const ops = { configSaved: vi.fn().mockResolvedValue(undefined) };
  const page = { refreshObsidian: vi.fn().mockResolvedValue(undefined) };
  const revision = signal(0);
  const root = signal<string | null>("/v");
  let disk: string | null;
  let service: VaultConfigEditService;

  beforeAll(() => {
    TestBed.initTestEnvironment(BrowserTestingModule, platformBrowserTesting());
  });

  beforeEach(() => {
    vi.restoreAllMocks();
    disk = FILE;
    root.set("/v");
    ops.configSaved.mockClear();
    page.refreshObsidian.mockClear();
    vi.spyOn(backend, "readVaultConfig").mockImplementation(() =>
      Promise.resolve(
        disk === null ? { text: "{}\n", exists: false } : { text: disk, exists: true },
      ),
    );
    vi.spyOn(backend, "validateVaultConfig").mockResolvedValue([]);
    vi.spyOn(backend, "writeVaultConfig").mockImplementation((text, expected) => {
      if (expected !== disk) return Promise.reject("changed-on-disk");
      disk = `${text.trimEnd()}\n`;
      return Promise.resolve({ language: null, folders: {}, files: {}, inboxConvert: true });
    });
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      providers: [
        { provide: WorkspaceService, useValue: { vaultRoot: root } },
        { provide: IndexService, useValue: { revision } },
        { provide: VaultOpsService, useValue: ops },
        { provide: SettingsPageService, useValue: page },
      ],
    });
    service = TestBed.inject(VaultConfigEditService);
  });

  it("opens with the file and is not dirty", async () => {
    await service.open();
    expect(service.text()).toBe(FILE);
    expect(service.exists()).toBe(true);
    expect(service.dirty()).toBe(false);
  });

  it("saves the edit, shows the file as written and lets the app use it", async () => {
    await service.open();
    service.edit(FILE.replace("Areas", "Bereiche"));
    expect(service.dirty()).toBe(true);
    expect(await service.save()).toBe(true);
    expect(backend.writeVaultConfig).toHaveBeenCalledWith(
      expect.stringContaining("Bereiche"),
      FILE,
    );
    expect(service.dirty()).toBe(false);
    expect(ops.configSaved).toHaveBeenCalledWith("/v/.nixe/config.json", 0);
    expect(page.refreshObsidian).toHaveBeenCalled();
  });

  it("does not save a file with faults and names the first one", async () => {
    await service.open();
    service.edit('{\n  "language": 3\n}');
    expect(await service.save()).toBe(false);
    expect(backend.writeVaultConfig).not.toHaveBeenCalled();
    expect(service.failure()).toContain("Line 2");
  });

  it("does not save a missing comma or two roles on one folder", async () => {
    await service.open();
    service.edit('{"a": 1 "b": 2}');
    expect(await service.save()).toBe(false);
    vi.mocked(backend.validateVaultConfig).mockResolvedValue([
      { path: "folders.projects", message: "one role per folder" },
    ]);
    service.edit('{"folders": {"areas": "X", "projects": "X"}}');
    expect(await service.save()).toBe(false);
    expect(service.failure()).toContain("one role per folder");
    expect(backend.writeVaultConfig).not.toHaveBeenCalled();
  });

  it("starts from the configuration in effect without a file and the first save creates it", async () => {
    disk = null;
    await service.open();
    expect(service.exists()).toBe(false);
    service.edit('{"folders": {"inbox": "In"}}');
    expect(await service.save()).toBe(true);
    expect(backend.writeVaultConfig).toHaveBeenCalledWith(expect.any(String), null);
    expect(service.exists()).toBe(true);
  });

  it("shows a change on disk as a conflict and never overwrites it", async () => {
    await service.open();
    service.edit('{"language": "de"}');
    disk = '{"language": "fr"}\n';
    expect(await service.save()).toBe(false);
    expect(service.conflict()).toBe('{"language": "fr"}\n');
    expect(disk).toBe('{"language": "fr"}\n');
    // Keep mine: the next save replaces what is on disk now.
    service.keepMine();
    await vi.waitFor(() => expect(service.conflict()).toBeNull());
    const saved = await service.save();
    expect([saved, service.failure()]).toEqual([true, null]);
    expect(disk).toContain('"de"');
  });

  it("reloads a change on disk when nothing is typed, and offers a reload when something is", async () => {
    await service.open();
    disk = '{"language": "fr"}\n';
    await service.checkDisk();
    expect(service.text()).toBe('{"language": "fr"}\n');
    expect(service.conflict()).toBeNull();

    service.edit('{"language": "de"}');
    disk = '{"language": "en"}\n';
    await service.checkDisk();
    expect(service.conflict()).toBe('{"language": "en"}\n');
    expect(service.text()).toBe('{"language": "de"}');
    await service.reload();
    expect(service.text()).toBe('{"language": "en"}\n');
    expect(service.conflict()).toBeNull();
  });

  it("keeps the draft when the tab is left and the editor opens again", async () => {
    await service.open();
    service.edit("{}");
    await service.open();
    expect(service.text()).toBe("{}");
  });

  it("forgets the draft when another vault opens", async () => {
    await service.open();
    service.edit("{}");
    root.set("/other");
    TestBed.tick();
    expect(service.text()).toBeNull();
  });

  it("shows the message of a write that the core refused", async () => {
    await service.open();
    vi.mocked(backend.writeVaultConfig).mockRejectedValueOnce("folders.x: outside the vault");
    service.edit('{"folders": {"inbox": "../x"}}');
    expect(await service.save()).toBe(false);
    expect(service.failure()).toBe(
      "The vault configuration could not be saved: folders.x: outside the vault",
    );
  });

  it("says that the file could not be read, until a retry works", async () => {
    vi.mocked(backend.readVaultConfig).mockRejectedValueOnce("os error 13");
    await service.open();
    expect(service.failure()).toBe("The vault configuration could not be read: os error 13");
    expect(service.text()).toBeNull();
    await service.reload();
    expect([service.failure(), service.text()]).toEqual([null, FILE]);
  });
});
