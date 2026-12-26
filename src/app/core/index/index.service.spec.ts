// @vitest-environment jsdom
import "@angular/compiler";
import { TestBed } from "@angular/core/testing";
import { BrowserTestingModule, platformBrowserTesting } from "@angular/platform-browser/testing";
import { listen } from "@tauri-apps/api/event";
import { beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(async () => ({ state: "idle", done: 0, total: 0, notes: 0, error: null })),
}));
vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn(async () => () => undefined) }));

import { VAULT_RESCANNED_EVENT, type VaultChange } from "../file/backend";
import { IndexService } from "./index.service";

describe("IndexService", () => {
  beforeAll(() => {
    TestBed.initTestEnvironment(BrowserTestingModule, platformBrowserTesting());
  });

  it("counts a rescan of the vault as a change and hands on what it found (#1972)", async () => {
    const service = TestBed.inject(IndexService);
    const listener = vi.fn();
    service.onChanges(listener);
    await service.init();
    const call = vi.mocked(listen).mock.calls.findLast(([name]) => name === VAULT_RESCANNED_EVENT)!;
    const changes: VaultChange[] = [{ path: "a.md", kind: "create" }];

    call[1]({ event: VAULT_RESCANNED_EVENT, id: 1, payload: changes });

    expect(service.revision()).toBe(1);
    expect(listener).toHaveBeenCalledWith(changes);
  });
});
