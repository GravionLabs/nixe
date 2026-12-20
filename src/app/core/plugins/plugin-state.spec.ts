// @vitest-environment jsdom
import "@angular/compiler";
import { signal } from "@angular/core";
import { TestBed } from "@angular/core/testing";
import { BrowserTestingModule, platformBrowserTesting } from "@angular/platform-browser/testing";
import { HxConfirmationService } from "@gravionlabs/helix-ui";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const invoke = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", () => ({ invoke }));

import type { PluginFolder } from "../file/backend";
import { WorkspaceService } from "../workspace/workspace.service";
import { PluginState } from "./plugin-state";

const vaultRoot = signal<string | null>("/v");
const confirmAsync = vi.fn();

/** The fake core: the plugins of the open vault. */
let folders: PluginFolder[];

const folder = (id: string, manifest?: string): PluginFolder => ({
  id,
  manifest: manifest ?? JSON.stringify({ id, name: `Plugin ${id}`, version: "1.0.0" }),
  fault: null,
  sha256: `sha-${id}`,
  enabled: false,
  changed: false,
});
const changes = () => invoke.mock.calls.filter(([command]) => command === "plugin_set_enabled");
const enabled = (state: PluginState) =>
  state
    .plugins()
    .filter((p) => p.enabled)
    .map((p) => p.id);

async function create(): Promise<PluginState> {
  const state = TestBed.inject(PluginState);
  TestBed.tick();
  await vi.waitFor(() => expect(state.plugins()).toHaveLength(folders.length));
  return state;
}

describe("PluginState", () => {
  beforeAll(() => TestBed.initTestEnvironment(BrowserTestingModule, platformBrowserTesting()));

  beforeEach(() => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    vaultRoot.set("/v");
    folders = [folder("broken", "{ no"), folder("demo")];
    confirmAsync.mockReset().mockResolvedValue(true);
    invoke.mockReset().mockImplementation(async (command: string, args?: unknown) => {
      if (command === "plugins_list")
        return { vault: `core:${vaultRoot()}`, plugins: folders.map((f) => ({ ...f })) };
      const { id, enabled: on } = args as { id: string; enabled: boolean };
      folders = folders.map((f) => (f.id === id ? { ...f, enabled: on, changed: false } : f));
    });
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      providers: [
        { provide: WorkspaceService, useValue: { vaultRoot } },
        { provide: HxConfirmationService, useValue: { confirmAsync } },
      ],
    });
  });

  it("lists the plugins of the open vault as disabled", async () => {
    const state = await create();
    expect(state.plugins().map((p) => p.id)).toEqual(["broken", "demo"]);
    expect(enabled(state)).toEqual([]);
    expect(confirmAsync).not.toHaveBeenCalled();
  });

  it("enables a plugin after the confirmed warning", async () => {
    const state = await create();
    await state.setEnabled("demo", true);
    expect(confirmAsync).toHaveBeenCalledTimes(1);
    expect(confirmAsync.mock.calls[0][0].message).toContain("full access of Nixe");
    expect(confirmAsync.mock.calls[0][0].message).toContain("Plugin demo");
    expect(changes()).toEqual([
      ["plugin_set_enabled", { vault: "core:/v", id: "demo", enabled: true, sha256: "sha-demo" }],
    ]);
    expect(enabled(state)).toEqual(["demo"]);
  });

  it("asks again for a plugin whose files changed since it was enabled (#1617)", async () => {
    folders[1] = { ...folders[1], changed: true, sha256: "sha-new" };
    const state = await create();
    expect(state.plugins()[1]).toMatchObject({ enabled: false, changed: true });
    await state.setEnabled("demo", true);
    expect(confirmAsync).toHaveBeenCalledTimes(1);
    expect(confirmAsync.mock.calls[0][0].message).toContain("changed since you enabled it");
    expect(changes()).toEqual([
      ["plugin_set_enabled", { vault: "core:/v", id: "demo", enabled: true, sha256: "sha-new" }],
    ]);
    expect(state.plugins()[1]).toMatchObject({ enabled: true, changed: false });
  });

  it("changes nothing before the answer or when it is no", async () => {
    let answer: (yes: boolean) => void = () => undefined;
    confirmAsync.mockReturnValue(new Promise<boolean>((resolve) => (answer = resolve)));
    const state = await create();
    const done = state.setEnabled("demo", true);
    expect(changes()).toEqual([]);
    answer(false);
    await done;
    expect(changes()).toEqual([]);
    expect(enabled(state)).toEqual([]);
  });

  it("disables without a question", async () => {
    folders[1].enabled = true;
    const state = await create();
    expect(enabled(state)).toEqual(["demo"]);
    await state.setEnabled("demo", false);
    expect(confirmAsync).not.toHaveBeenCalled();
    expect(enabled(state)).toEqual([]);
  });

  it.each(["broken", "unknown"])("does not enable the plugin %s", async (id) => {
    const state = await create();
    await state.setEnabled(id, true);
    expect(confirmAsync).not.toHaveBeenCalled();
    expect(changes()).toEqual([]);
  });

  it("sends the vault the user was asked about, also when another one opened meanwhile", async () => {
    const state = await create();
    confirmAsync.mockImplementation(async () => {
      vaultRoot.set("/other");
      TestBed.tick();
      await Promise.resolve();
      return true;
    });
    await state.setEnabled("demo", true);
    expect(changes()[0][1]).toMatchObject({ vault: "core:/v" });
  });

  it("stays disabled and tells the error when saving fails", async () => {
    const state = await create();
    const core = invoke.getMockImplementation()!;
    invoke.mockImplementation(async (command: string, args?: unknown) => {
      if (command === "plugin_set_enabled") throw new Error("disk full");
      return core(command, args);
    });
    await state.setEnabled("demo", true);
    expect(enabled(state)).toEqual([]);
    expect(state.error()).toContain("disk full");
    await state.refresh();
    expect(state.error()).toBeNull();
  });

  it("lists nothing when the list cannot be read", async () => {
    const state = await create();
    invoke.mockRejectedValue(new Error("no access"));
    await state.refresh();
    expect(state.plugins()).toEqual([]);
    expect(state.error()).toContain("no access");
  });

  it("drops the list when the vault closes", async () => {
    const state = await create();
    vaultRoot.set(null);
    TestBed.tick();
    expect(state.plugins()).toEqual([]);
  });

  it("ignores the late list of the vault before", async () => {
    const state = await create();
    let late: (list: unknown) => void = () => undefined;
    invoke.mockImplementationOnce(() => new Promise((resolve) => (late = resolve)));
    const first = state.refresh();
    folders = [folder("fresh")];
    vaultRoot.set("/other");
    TestBed.tick();
    await vi.waitFor(() => expect(state.plugins().map((p) => p.id)).toEqual(["fresh"]));
    late({ vault: "core:/v", plugins: [{ ...folder("demo"), enabled: true }] });
    await first;
    expect(state.plugins().map((p) => p.id)).toEqual(["fresh"]);
  });
});
