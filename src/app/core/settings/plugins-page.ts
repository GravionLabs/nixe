import type { TemplateRef } from "@angular/core";
import type { HxSettingItem, HxSettingsPage } from "@gravionlabs/helix-app";

import type { PluginEntry } from "../plugins/plugin-discovery";
import type { CustomSettingRow } from "./builtin-sections";
import type { UnmappedSetting } from "./setting-rows";

/** The plugins of the open vault (#910), as the settings page of the vault group shows them. */
export interface PluginsSource {
  list: () => readonly PluginEntry[];
  error: () => string | null;
  /** The error of a plugin that failed while it ran; it can still be switched. */
  failure: (id: string) => string | null;
  /** The parts of Obsidian's API the plugin used that Nixe does not map; follows the run. */
  unmapped: (id: string) => readonly string[];
  /** Enabling asks the user first; resolves once the answer is saved or declined. */
  setEnabled: (id: string, on: boolean) => Promise<void>;
  /** Removes a plugin after a question; left out on phones. */
  remove?: (id: string) => Promise<void>;
  /** Adds a plugin from a folder; left out on phones, which run no plugins. */
  add?: {
    /** False while no vault is listed to copy into. */
    available: () => boolean;
    run: () => Promise<void>;
  };
}

/** Settings → Vault → Plugins: one switch per plugin folder, on the desktop with **Remove**
 * below it, and **Add plugin…**. An enabled plugin that used API Nixe lacks has a note between the
 * two, a custom row with the template of `unmappedRow`; without the template it is left out. */
export function pluginsPage(
  plugins: PluginsSource,
  unmappedRow: () => TemplateRef<unknown> | null = () => null,
): HxSettingsPage {
  /** Why a plugin that was enabled does not run as before: its files changed (#1617) or it failed. */
  const note = (p: PluginEntry): string | null => {
    if (p.changed)
      return $localize`:@@settings.plugins.changed:Changed since you enabled it: disabled until you enable it again.`;
    const error = plugins.failure(p.id);
    return error === null
      ? null
      : $localize`:@@settings.plugins.failed:The plugin failed: ${error}:error:`;
  };
  const removeItems = (p: PluginEntry): HxSettingItem[] => {
    const remove = plugins.remove;
    if (!remove) return [];
    return [
      {
        kind: "action",
        // Not `plugin-…`: that is the switch of a plugin with such an id.
        id: `remove-plugin-${p.id}`,
        label: $localize`:@@settings.plugins.remove.label:Remove ${p.name}:name:`,
        keywords: ["plugin", "obsidian", "extension", "uninstall", "delete", p.id],
        buttonLabel: $localize`:@@settings.plugins.remove.button:Remove`,
        severity: "danger",
        run: () => remove(p.id),
      },
    ];
  };
  const unmappedItems = (p: PluginEntry): CustomSettingRow<UnmappedSetting>[] => {
    const template = unmappedRow();
    const names = p.enabled && template ? plugins.unmapped(p.id) : [];
    if (!template || names.length === 0) return [];
    const id = `unmapped-plugin-${p.id}`;
    return [
      {
        kind: "custom",
        id,
        label: $localize`:@@settings.plugins.unmapped.label:Missing in Nixe for ${p.name}:name:`,
        keywords: ["plugin", "obsidian", "api", "unsupported", p.id, ...names],
        template,
        row: { id, names },
      },
    ];
  };
  const items = (list: readonly PluginEntry[]): HxSettingItem[] =>
    list.flatMap((p) => [
      {
        kind: "toggle",
        id: `plugin-${p.id}`,
        label: p.name,
        description: p.error ?? note(p) ?? `${p.id} ${p.version}`,
        keywords: ["plugin", "obsidian", "extension", p.id],
        disabled: () => p.error !== null,
        get: () => p.enabled,
        set: (on) => plugins.setEnabled(p.id, on),
      },
      ...unmappedItems(p),
      ...removeItems(p),
    ]);
  const addItems = (): HxSettingItem[] => {
    const add = plugins.add;
    if (!add) return [];
    return [
      {
        kind: "action",
        id: "plugins-add",
        label: $localize`:@@settings.plugins.add.label:Add a plugin`,
        description: $localize`:@@settings.plugins.add.description:Copies the plugin of a folder with \`manifest.json\` and \`main.js\` into this vault. It is off until you turn it on.`,
        keywords: ["plugin", "obsidian", "extension", "install", "folder"],
        buttonLabel: $localize`:@@settings.plugins.add.button:Add plugin…`,
        severity: "secondary",
        disabled: () => !add.available(),
        run: () => add.run(),
      },
    ];
  };
  return {
    id: "plugins",
    group: "vault",
    title: $localize`:@@settings.plugins.page:Plugins`,
    order: 50,
    sections: () => {
      const list = plugins.list();
      return [
        {
          id: "plugins",
          description:
            plugins.error() ??
            $localize`:@@settings.plugins.description:The plugins in \`.nixe/plugins/\` of this vault. A plugin is disabled until you enable it on this device; enabled plugins run in the desktop app.`,
          items: [
            ...(list.length > 0
              ? items(list)
              : [
                  {
                    kind: "readonly" as const,
                    id: "plugins-none",
                    label: $localize`:@@settings.plugins.page:Plugins`,
                    keywords: ["plugin", "obsidian", "extension"],
                    value: () => $localize`:@@settings.plugins.none:No plugins`,
                  },
                ]),
            ...addItems(),
          ],
        },
      ];
    },
  };
}
