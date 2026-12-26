import "@angular/compiler";
import { signal, type TemplateRef } from "@angular/core";
import type { HxSettingItem } from "@gravionlabs/helix-app";
import { describe, expect, it, vi } from "vitest";

import type { PluginEntry } from "../plugins/plugin-discovery";
import { pluginsPage } from "./plugins-page";

const entry = (over: Partial<PluginEntry> & Pick<PluginEntry, "id">): PluginEntry => ({
  name: over.id,
  version: "1.0.0",
  error: null,
  enabled: false,
  changed: false,
  sha256: "ab",
  ...over,
});

function setup() {
  const setEnabled = vi.fn(async () => undefined);
  const error = signal<string | null>(null);
  const failure = vi.fn((_id: string): string | null => null);
  const unmapped = (): readonly string[] => [];
  const list = signal<PluginEntry[]>([]);
  const page = pluginsPage({ list, error, failure, unmapped, setEnabled });
  const section = () => page.sections()[0];
  const toggles = () =>
    section().items.map((item: HxSettingItem) => {
      if (item.kind !== "toggle") throw new Error("toggle expected");
      return item;
    });
  return { setEnabled, error, failure, list, page, section, toggles };
}

describe("pluginsPage", () => {
  it("lists the plugins, an invalid one with its error and not to be enabled (#910)", () => {
    const { setEnabled, error, list, page, section, toggles } = setup();
    expect([page.id, page.group]).toEqual(["plugins", "vault"]);
    expect(section().items.map((i) => i.id)).toEqual(["plugins-none"]);

    list.set([
      entry({ id: "broken", version: "", error: "No manifest", sha256: null }),
      entry({ id: "demo", name: "Demo" }),
    ]);
    const [broken, demo] = toggles();
    expect([broken.description, broken.disabled?.(), broken.get()]).toEqual([
      "No manifest",
      true,
      false,
    ]);
    expect([demo.label, demo.description, demo.disabled?.(), demo.get()]).toEqual([
      "Demo",
      "demo 1.0.0",
      false,
      false,
    ]);
    void demo.set(true);
    expect(setEnabled).toHaveBeenCalledWith("demo", true);

    error.set("disk full");
    expect(section().description).toBe("disk full");
  });

  it("shows a plugin whose files changed since it was enabled as off, to be enabled again (#1617)", () => {
    const { setEnabled, failure, list, toggles } = setup();
    failure.mockReturnValue("boom");
    list.set([entry({ id: "pulled", changed: true })]);
    const [pulled] = toggles();
    expect([pulled.description, pulled.disabled?.(), pulled.get()]).toEqual([
      "Changed since you enabled it: disabled until you enable it again.",
      false,
      false,
    ]);
    void pulled.set(true);
    expect(setEnabled).toHaveBeenCalledWith("pulled", true);
  });

  it("offers Add plugin…, also with an empty list, where plugins can be added (#1947)", () => {
    const list = signal<PluginEntry[]>([]);
    const available = signal(true);
    const run = vi.fn(async () => undefined);
    const page = pluginsPage({
      list,
      error: () => null,
      failure: () => null,
      unmapped: () => [],
      setEnabled: async () => undefined,
      add: { available, run },
    });
    const ids = () => page.sections()[0].items.map((i) => i.id);
    const action = () => {
      const item = page.sections()[0].items.at(-1)!;
      if (item.kind !== "action") throw new Error("action expected");
      return item;
    };
    expect(ids()).toEqual(["plugins-none", "plugins-add"]);
    list.set([entry({ id: "demo" })]);
    expect(ids()).toEqual(["plugin-demo", "plugins-add"]);
    expect([action().buttonLabel, action().disabled?.()]).toEqual(["Add plugin…", false]);
    void action().run();
    expect(run).toHaveBeenCalledOnce();
    available.set(false);
    expect(action().disabled?.()).toBe(true);
  });

  it("offers Remove for every plugin, also one with an error, where they can be removed (#1948)", () => {
    const list = signal<PluginEntry[]>([]);
    const remove = vi.fn(async (_id: string) => undefined);
    const source = {
      list,
      error: () => null,
      failure: () => null,
      unmapped: () => [],
      setEnabled: vi.fn(),
    };
    const page = pluginsPage({ ...source, remove });
    const items = () => page.sections()[0].items;
    expect(items().map((i) => i.id)).toEqual(["plugins-none"]);

    list.set([entry({ id: "broken", error: "No manifest" }), entry({ id: "demo", name: "Demo" })]);
    expect(items().map((i) => i.id)).toEqual([
      "plugin-broken",
      "remove-plugin-broken",
      "plugin-demo",
      "remove-plugin-demo",
    ]);
    const [, broken, , demo] = items();
    if (broken.kind !== "action" || demo.kind !== "action") throw new Error("action expected");
    expect([demo.label, demo.buttonLabel, broken.disabled?.()]).toEqual([
      "Remove Demo",
      "Remove",
      undefined,
    ]);
    void broken.run();
    expect(remove).toHaveBeenCalledExactlyOnceWith("broken");

    expect(
      pluginsPage(source)
        .sections()[0]
        .items.map((i) => i.id),
    ).toEqual(["plugin-broken", "plugin-demo"]);
  });

  it("notes below the switch of an enabled plugin the API it used that Nixe lacks (#1985)", () => {
    const list = signal<PluginEntry[]>([]);
    const names = signal<Readonly<Record<string, readonly string[]>>>({});
    const template = {} as TemplateRef<unknown>;
    const source = {
      list,
      error: () => null,
      failure: () => null,
      unmapped: (id: string) => names()[id] ?? [],
      setEnabled: vi.fn(),
      remove: vi.fn(),
    };
    const page = pluginsPage(source, () => template);
    const items = () => page.sections()[0].items;
    const ids = () => items().map((i) => i.id);
    list.set([entry({ id: "demo", name: "Demo", enabled: true }), entry({ id: "off" })]);
    // Nothing touched: no note.
    expect(ids()).toEqual(["plugin-demo", "remove-plugin-demo", "plugin-off", "remove-plugin-off"]);

    // A disabled plugin shows none, whatever was recorded.
    names.set({ demo: ["app.plugins"], off: ["app.plugins"] });
    expect(ids()).toEqual([
      "plugin-demo",
      "unmapped-plugin-demo",
      "remove-plugin-demo",
      "plugin-off",
      "remove-plugin-off",
    ]);
    const note = () => items()[1];
    expect(note()).toMatchObject({
      kind: "custom",
      label: "Missing in Nixe for Demo",
      template,
      row: { names: ["app.plugins"] },
    });

    names.set({ demo: ["app.plugins", "obsidian.setIcon"] });
    expect(note()).toMatchObject({ row: { names: ["app.plugins", "obsidian.setIcon"] } });

    // Without the host of the view there is no template, and so no note.
    expect(
      pluginsPage(source)
        .sections()[0]
        .items.map((i) => i.id),
    ).not.toContain("unmapped-plugin-demo");
  });
});
