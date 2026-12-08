// @vitest-environment jsdom
import "@angular/compiler";
import { TestBed } from "@angular/core/testing";
import { BrowserTestingModule, platformBrowserTesting } from "@angular/platform-browser/testing";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/plugin-opener", () => ({ revealItemInDir: vi.fn() }));

import { backend } from "../file/backend";
import { VaultProfileEditService } from "./vault-profile-edit.service";
import { VaultProfilesService } from "./vault-profiles.service";

const START = '{\n  "id": "mine",\n  "version": 1\n}\n';

describe("VaultProfileEditService", () => {
  let disk = START;

  beforeAll(() => TestBed.initTestEnvironment(BrowserTestingModule, platformBrowserTesting()));
  beforeEach(() => {
    vi.restoreAllMocks();
    TestBed.resetTestingModule();
    disk = START;
    vi.spyOn(backend, "vaultProfileRead").mockImplementation(async () => ({
      text: disk,
      exists: true,
    }));
    vi.spyOn(backend, "vaultProfileValidate").mockResolvedValue([]);
    vi.spyOn(backend, "vaultProfileWrite").mockImplementation(async (_id, text, expected) => {
      if (expected !== disk) throw "changed-on-disk";
      disk = text;
    });
  });

  const open = async () => {
    const service = TestBed.inject(VaultProfileEditService);
    const draft = service.draft("mine");
    await draft.open();
    return { service, draft };
  };

  it("keeps one draft per profile until it is forgotten", async () => {
    const { service, draft } = await open();
    draft.edit("{}");
    expect(service.draft("mine")).toBe(draft);
    expect(service.draft("other")).not.toBe(draft);
    service.forget("mine");
    expect(service.draft("mine").text()).toBeNull();
  });

  it("saves a valid manifest and raises the revision of the profiles", async () => {
    const { draft } = await open();
    const profiles = TestBed.inject(VaultProfilesService);
    draft.edit('{ "id": "mine" }');
    expect(await draft.save()).toBe(true);
    expect(backend.vaultProfileWrite).toHaveBeenCalledWith("mine", '{ "id": "mine" }', START);
    expect(draft.dirty()).toBe(false);
    expect(profiles.revision()).toBe(1);
  });

  it("does not save a manifest with a fault and names its line", async () => {
    const { draft } = await open();
    vi.mocked(backend.vaultProfileValidate).mockResolvedValue([
      { path: "version", message: "0 is less than the minimum of 1" },
    ]);
    draft.edit(START.replace("1", "0"));
    expect(await draft.save()).toBe(false);
    expect(draft.failure()).toBe("Not saved. Line 3: 0 is less than the minimum of 1");
    expect(backend.vaultProfileWrite).not.toHaveBeenCalled();
  });

  it("refuses a save over a changed file and offers to keep the edits", async () => {
    const { draft } = await open();
    draft.edit("{}");
    disk = '{ "theirs": true }';
    expect(await draft.save()).toBe(false);
    expect(draft.conflict()).toBe(disk);
    draft.keepMine();
    await vi.waitFor(() => expect(draft.conflict()).toBeNull());
    expect(await draft.save()).toBe(true);
    expect(disk).toBe("{}");
  });

  it("takes the file on disk with reload", async () => {
    const { draft } = await open();
    draft.edit("{}");
    disk = '{ "theirs": true }';
    await draft.checkDisk();
    expect(draft.conflict()).toBe(disk);
    await draft.reload();
    expect(draft.text()).toBe(disk);
    expect(draft.conflict()).toBeNull();
  });

  it("shows why the core refused a save", async () => {
    const { draft } = await open();
    vi.mocked(backend.vaultProfileWrite).mockRejectedValue("disk full");
    draft.edit("{}");
    expect(await draft.save()).toBe(false);
    expect(draft.failure()).toContain("disk full");
  });
});
