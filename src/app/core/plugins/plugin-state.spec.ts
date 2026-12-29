// @vitest-environment jsdom
import "@angular/compiler";
import { signal } from "@angular/core";
import { TestBed } from "@angular/core/testing";
import { BrowserTestingModule, platformBrowserTesting } from "@angular/platform-browser/testing";
import { HxConfirmationService } from "@gravionlabs/helix-ui";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const invoke = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", () => ({ invoke }));

import { DialogFake } from "../../../testing/dialog-fake";
import { DialogService } from "../dialog/dialog.service";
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

  let dialog: DialogFake;

  beforeEach(() => {
    dialog = new DialogFake();
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    vaultRoot.set("/v");
    folders = [folder("broken", "{ no"), folder("demo")];
    confirmAsync.mockReset().mockResolvedValue(true);
    dialog.path = "/home/me/new-plugin";
    invoke.mockReset().mockImplementation(async (command: string, args?: unknown) => {
      if (command === "plugins_list")
        return { vault: `core:${vaultRoot()}`, plugins: folders.map((f) => ({ ...f })) };
      if (command === "plugin_add") {
        folders = [...folders, folder("new-plugin")];
        return;
      }
      if (command === "plugin_remove") {
        folders = folders.filter((f) => f.id !== (args as { id: string }).id);
        return;
      }
      const { id, enabled: on } = args as { id: string; enabled: boolean };
      folders = folders.map((f) => (f.id === id ? { ...f, enabled: on, changed: false } : f));
    });
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      providers: [
        { provide: DialogService, useValue: dialog },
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

  it("adds the plugin of the chosen folder, switched off (#1947)", async () => {
    const state = await create();
    await state.add();
    expect(dialog.opened).toEqual([{ directory: true, multiple: false }]);
    expect(invoke).toHaveBeenCalledWith("plugin_add", {
      vault: "core:/v",
      folder: "/home/me/new-plugin",
    });
    expect(state.plugins().map((p) => p.id)).toEqual(["broken", "demo", "new-plugin"]);
    expect(enabled(state)).toEqual([]);
    expect(changes()).toEqual([]);
    expect(state.error()).toBeNull();
  });

  it("does nothing when the folder dialog is cancelled (#1947)", async () => {
    const state = await create();
    state.error.set("an earlier error");
    dialog.path = null;
    invoke.mockClear();
    await state.add();
    expect(invoke).not.toHaveBeenCalled();
    expect(state.error()).toBe("an earlier error");
  });

  it("shows a refusal and keeps the list as it was (#1947)", async () => {
    const state = await create();
    const before = state.plugins();
    const core = invoke.getMockImplementation()!;
    invoke.mockImplementation(async (command: string, args?: unknown) => {
      if (command === "plugin_add")
        throw { code: "unknown", params: {}, detail: "the folder has no main.js" };
      return core(command, args);
    });
    await state.add();
    expect(state.error()).toBe("the folder has no main.js");
    expect(state.plugins()).toEqual(before);
  });

  it("shows a dialog that fails", async () => {
    const state = await create();
    vi.spyOn(dialog, "open").mockRejectedValue(new Error("no dialog"));
    await state.add();
    expect(state.error()).toContain("no dialog");
  });

  it("sends the vault the action was used for, also when another one opened meanwhile", async () => {
    const state = await create();
    vi.spyOn(dialog, "open").mockImplementation(async () => {
      vaultRoot.set("/other");
      TestBed.tick();
      return "/home/me/new-plugin";
    });
    await state.add();
    expect(invoke).toHaveBeenCalledWith(
      "plugin_add",
      expect.objectContaining({ vault: "core:/v" }),
    );
  });

  it("asks for no folder while no vault is listed", async () => {
    const state = await create();
    vaultRoot.set(null);
    TestBed.tick();
    await state.add();
    expect(dialog.opened).toEqual([]);
  });

  /** The commands to the core and the wait for the runtime, in their order. */
  const steps = (state: PluginState) => {
    const order: unknown[] = [];
    const core = invoke.getMockImplementation()!;
    invoke.mockImplementation(async (command: string, args?: unknown) => {
      if (command !== "plugins_list") order.push([command, args]);
      return core(command, args);
    });
    state.follow = async () => void order.push(["follow", enabled(state)]);
    return order;
  };

  it("removes a plugin after the question (#1948)", async () => {
    const state = await create();
    const order = steps(state);
    await state.remove("demo");
    expect(confirmAsync).toHaveBeenCalledTimes(1);
    expect(confirmAsync.mock.calls[0][0].message).toContain('Remove "Plugin demo" (demo)?');
    expect(order).toEqual([["plugin_remove", { vault: "core:/v", id: "demo" }]]);
    expect(state.plugins().map((p) => p.id)).toEqual(["broken"]);
    expect(state.error()).toBeNull();
  });

  it("removes a plugin that has an error (#1948)", async () => {
    const state = await create();
    await state.remove("broken");
    expect(state.plugins().map((p) => p.id)).toEqual(["demo"]);
  });

  it("disables a running plugin and waits for it to stop before the move (#1948)", async () => {
    folders[1].enabled = true;
    const state = await create();
    const order = steps(state);
    await state.remove("demo");
    expect(order).toEqual([
      ["plugin_set_enabled", { vault: "core:/v", id: "demo", enabled: false, sha256: null }],
      ["follow", []],
      ["plugin_remove", { vault: "core:/v", id: "demo" }],
    ]);
  });

  it("changes nothing when the question is declined (#1948)", async () => {
    folders[1].enabled = true;
    confirmAsync.mockResolvedValue(false);
    const state = await create();
    const order = steps(state);
    await state.remove("demo");
    expect(order).toEqual([]);
    expect(enabled(state)).toEqual(["demo"]);
  });

  it("asks once while a removal is pending, and again after it (#1948)", async () => {
    let answer: (yes: boolean) => void = () => undefined;
    confirmAsync.mockReturnValueOnce(new Promise<boolean>((resolve) => (answer = resolve)));
    const state = await create();
    const first = state.remove("demo");
    await state.remove("demo");
    expect(confirmAsync).toHaveBeenCalledTimes(1);
    answer(false);
    await first;
    await state.remove("demo");
    expect(confirmAsync).toHaveBeenCalledTimes(2);
  });

  it("does not move a plugin that cannot be disabled (#1948)", async () => {
    folders[1].enabled = true;
    const state = await create();
    const core = invoke.getMockImplementation()!;
    invoke.mockImplementation(async (command: string, args?: unknown) => {
      if (command === "plugin_set_enabled") throw new Error("disk full");
      return core(command, args);
    });
    await state.remove("demo");
    expect(invoke).not.toHaveBeenCalledWith("plugin_remove", expect.anything());
    expect(state.error()).toContain("disk full");
  });

  it("keeps the plugin off and shows the error when the move fails (#1948)", async () => {
    folders[1].enabled = true;
    const state = await create();
    const core = invoke.getMockImplementation()!;
    invoke.mockImplementation(async (command: string, args?: unknown) => {
      if (command === "plugin_remove") throw new Error("no space");
      return core(command, args);
    });
    await state.remove("demo");
    expect(state.plugins().map((p) => p.id)).toEqual(["broken", "demo"]);
    expect(enabled(state)).toEqual([]);
    expect(state.error()).toContain("no space");
  });

  it("does not let an older list enable the plugin again (#1948)", async () => {
    folders[1].enabled = true;
    const state = await create();
    let late: (list: unknown) => void = () => undefined;
    invoke.mockImplementationOnce(() => new Promise((resolve) => (late = resolve)));
    const older = state.refresh();
    state.follow = async () => {
      late({ vault: "core:/v", plugins: [{ ...folder("demo"), enabled: true }] });
      await older;
      expect(enabled(state)).toEqual([]);
    };
    await state.remove("demo");
    expect(state.plugins().map((p) => p.id)).toEqual(["broken"]);
  });

  it("sends the vault the question was about, also when another one opened meanwhile (#1948)", async () => {
    const state = await create();
    confirmAsync.mockImplementation(async () => {
      vaultRoot.set("/other");
      TestBed.tick();
      return true;
    });
    await state.remove("demo");
    expect(invoke).toHaveBeenCalledWith("plugin_remove", { vault: "core:/v", id: "demo" });
  });
});
