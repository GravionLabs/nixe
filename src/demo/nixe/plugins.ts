// The plugins of the demo vault (#910): one valid, one with an invalid manifest; enabled in memory.
import type { PluginList } from "../../app/core/file/backend";
import type { Answers } from "../kit/backend";
import { VAULT } from "./data";

const str = (args: Record<string, unknown> | undefined, key: string): string => {
  const value = args?.[key];
  return typeof value === "string" ? value : "";
};

export function demoPlugins(): Answers {
  const enabled = new Set<string>();
  const data = new Map<string, string>();
  const plugin = (id: string, manifest: object) => ({
    id,
    manifest: JSON.stringify({ id, ...manifest }),
    fault: null,
    sha256: "0".repeat(64),
    enabled: enabled.has(id),
    changed: false,
  });
  // The folders added with **Add plugin…** (#1947), by their name.
  const added = new Set<string>();
  const list = (): PluginList => ({
    vault: VAULT,
    plugins: [
      plugin("broken-plugin", { name: "Broken plugin" }),
      plugin("number-headings-obsidian", { name: "Number Headings", version: "1.16.0" }),
      ...[...added].map((id) => plugin(id, { name: id, version: "1.0.0" })),
    ].sort((a, b) => a.id.localeCompare(b.id)),
  });
  return {
    plugins_list: () => list(),
    plugin_add: (a) => {
      const id = str(a, "folder").split("/").pop() ?? "";
      if (list().plugins.some((p) => p.id === id))
        throw new Error(`the vault already has a plugin with the id ${id}`);
      added.add(id);
    },
    plugin_set_enabled: (a) => {
      if (a?.["enabled"] === true) enabled.add(str(a, "id"));
      else enabled.delete(str(a, "id"));
    },
    plugin_data_load: (a) => data.get(str(a, "id")) ?? null,
    plugin_data_save: (a) => void data.set(str(a, "id"), str(a, "text")),
  };
}
