import { Injectable, Injector, inject } from "@angular/core";
import { HxSettingsRegistry, type HxSettingItem } from "@gravionlabs/helix-app";
import { HxMessageService } from "@gravionlabs/helix-ui";
import moment from "moment";

import { CommandRegistry } from "../commands/command-registry";
import { DailyService } from "../daily/daily.service";
import type { DailyConfig } from "../daily/daily-core";
import { backend } from "../file/backend";
import { commandErrorMessage } from "../i18n/command-error";
import { EditorService } from "../editor/editor.service";
import { DocumentService } from "../file/document.service";
import { isMarkdownPath } from "../markdown/paths";
import { ShellService } from "../shell/shell.service";
import { WorkspaceService } from "../workspace/workspace.service";
import { EditorFacade, type ObsidianEditor } from "./editor-facade";
import {
  type MarkdownViewLike,
  type NoticeHandle,
  type ObsidianCommand,
  type PluginInstance,
  type PluginManifest,
  createObsidianApi,
} from "./obsidian-api";
import type { PluginCode } from "./plugin-code";
import { PLUGIN_MANIFEST } from "./plugin-discovery";
import { PluginFailures } from "./plugin-failures";
import { PluginMarkdown } from "./plugin-markdown";
import { PluginModals } from "./plugin-modals";
import { PluginRegistrations } from "./plugin-registrations";
import { PLUGIN_CODE_LOADER } from "./plugin-script.service";
import { type PluginSettingTabLike, domSink, tooltipOf } from "./plugin-settings";
import { PluginTooltips } from "./plugin-tooltips";
import { PluginVault } from "./plugin-vault";
import { PluginWorkspace } from "./plugin-workspace";
import { PluginViewRegistry } from "./plugin-views";

/** The group of the settings that holds one page for every enabled plugin with a settings tab. */
const SETTINGS_GROUP = "plugins";
/** How long a `Notice` stays without a duration, in ms (as in Obsidian). */
const NOTICE_MS = 5000;

/** The vault a run of a plugin belongs to. */
interface RunVault {
  readonly root: string | null;
  readonly key: string;
}

/** One run of a plugin, from `enable` to `disable`. */
interface RunningPlugin {
  readonly registrations: PluginRegistrations;
  /** Null until `main.js` ran. */
  instance: PluginInstance | null;
}

/**
 * Loads plugins written for Obsidian (docs/plugins.md). A plugin runs with the full access of the
 * app; `PluginRuntime` says which of them run.
 */
@Injectable({ providedIn: "root" })
export class PluginHost {
  private readonly registry = inject(CommandRegistry);
  private readonly doc = inject(DocumentService);
  private readonly editorService = inject(EditorService);
  private readonly facade = new EditorFacade(() => this.editorService.handle?.view?.() ?? null);

  private readonly code = inject(PLUGIN_CODE_LOADER);
  private readonly vault = inject(PluginVault);
  private readonly workspace = inject(WorkspaceService);
  private readonly failures = inject(PluginFailures);
  private readonly markdown = inject(PluginMarkdown);
  private readonly settings = inject(HxSettingsRegistry);
  private readonly messages = inject(HxMessageService);
  private readonly views = inject(PluginViewRegistry);
  private readonly modals = inject(PluginModals);
  private readonly tooltips = inject(PluginTooltips);
  private readonly notes = inject(PluginWorkspace);
  private readonly shell = inject(ShellService);
  private readonly injector = inject(Injector);
  /** The last write of the data of a plugin: the next one waits for it, so they land in order. */
  private readonly saving = new Map<string, Promise<unknown>>();

  constructor() {
    // Without pages the group is not listed.
    this.settings.registerGroup({
      id: SETTINGS_GROUP,
      title: $localize`:@@settings.plugins.page:Plugins`,
      order: 250,
    });
  }

  /** The enabled plugins by id, also while their `onload` is pending. */
  private readonly running = new Map<string, RunningPlugin>();
  private readonly touched = new Map<string, Set<string>>();
  /** The `app` of every enabled plugin, in the order they were enabled. */
  private apps: object[] = [];

  /**
   * Runs a plugin: `manifest` is its parsed `manifest.json`; its `main.js` comes from the loader of
   * `PLUGIN_CODE_LOADER`. Rejects when the manifest is invalid, the code cannot be loaded or does
   * not parse, `onload` fails or the plugin is disabled meanwhile; nothing it registered is left
   * then. `vaultKey` is the `PluginList.vault` the plugin was listed for: `saveData` and `loadData`
   * reject when the core has another vault open.
   */
  async enable(manifest: unknown, vaultKey: string): Promise<void> {
    const parsed = PLUGIN_MANIFEST.parse(manifest);
    const { id } = parsed;
    if (this.running.has(id)) throw new Error(`The plugin "${id}" is already enabled`);
    const registrations = new PluginRegistrations();
    registrations.add(this.vault.attach());
    // The toasts of the run that can still show: one undo for all, so finished ones leave nothing.
    const toasts = new Set<number>();
    registrations.add(() => {
      for (const key of toasts) this.messages.remove(key);
      toasts.clear();
    });
    const plugin: RunningPlugin = { registrations, instance: null };
    this.running.set(id, plugin);
    this.failures.clear(id);
    const touched = new Set<string>();
    const tabs: PluginSettingTabLike[] = [];
    this.touched.set(id, touched);

    // Set below: a command reads the view when it runs, after the api exists.
    let activeView: () => MarkdownViewLike | null = () => null;
    // The vault of this run: `root` as the workspace shows it, `key` for the core, which opens
    // another one before the workspace does.
    const vault = { root: this.workspace.vaultRoot(), key: vaultKey };
    const daily: DailyConfig = { folder: "", format: "", template: "" };
    const api = createObsidianApi({
      daily,
      addCommand: (command) => {
        if (registrations.closed) return;
        registrations.add(this.addCommand(parsed, command, () => activeView()));
      },
      addPostProcessor: (run, order) =>
        registrations.add(this.markdown.addPostProcessor(parsed.name, run, order)),
      addCodeBlockProcessor: (language, run, order) =>
        registrations.add(this.markdown.addCodeBlockProcessor(parsed.name, language, run, order)),
      onDisable: (undo) => registrations.add(undo),
      editor: () => (this.facade.active() ? this.facade : null),
      showModal: (el, close) => {
        if (registrations.closed) return () => {};
        const hide = this.modals.show(el, close);
        // Disabling the plugin closes its dialogs.
        const forget = registrations.add(close);
        return () => {
          forget();
          hide();
        };
      },
      activeNote: () => {
        const path = this.doc.path();
        return path !== null && isMarkdownPath(path) ? (this.vault.fileAt(path) ?? { path }) : null;
      },
      ...this.vault.api((undo) => registrations.add(undo)),
      workspace: this.notes.api((undo) => registrations.add(undo)),
      unmapped: (name) => touched.add(name),
      loadData: () => this.loadData(id, vault),
      saveData: (data) => this.saveData(id, vault, data),
      addSettingTab: (tab) => {
        if (!registrations.closed)
          registrations.add(
            this.addSettingTab(parsed, tab, tabs, (t, failed) => api.settingItems(t, failed)),
          );
      },
      registerView: (type, creator) => {
        if (registrations.closed) return;
        const failed = (err: unknown) => {
          // Enabled again meanwhile: the failure is not one of the new run.
          if (!registrations.closed || !this.running.has(id)) this.failures.set(id, err);
        };
        registrations.add(this.views.register(type, creator, failed));
      },
      createLeaf: () => this.views.createLeaf(),
      leavesOfType: (type) => this.views.leavesOfType(type),
      detachLeavesOfType: (type) => this.views.close(type),
      revealLeaf: (leaf) => {
        const panel = this.views.panelId(leaf);
        if (panel !== null) this.shell.show(panel);
      },
      notice: (text, duration) => this.notice(text, duration, registrations, toasts),
    });
    activeView = () => api.activeView();
    registrations.add(this.provideGlobals(api.app));
    try {
      await this.loadDaily(daily);
      const code = await this.code.load(id);
      if (registrations.closed) throw new Error(`The plugin "${id}" was disabled while it loaded`);
      const main = evaluate(code, api.module);
      if (typeof main !== "function" || !(main.prototype instanceof api.Plugin))
        throw new Error(`The main.js of the plugin "${id}" exports no Plugin class`);
      plugin.instance = new (main as typeof api.Plugin)(api.app, parsed);
      await plugin.instance.onload();
    } catch (err) {
      // Disabled meanwhile: nothing is left to undo, and the id can belong to the next run.
      if (!registrations.closed) {
        this.running.delete(id);
        registrations.close();
        this.failures.set(id, err);
      }
      throw err;
    }
    if (registrations.closed) throw new Error(`The plugin "${id}" was disabled while it loaded`);
  }

  /**
   * Stops a plugin: undoes everything it registered, then runs its `onunload`. Never rejects: a
   * plugin that fails here is disabled too and marked failed. Also forgets an earlier failure.
   */
  async disable(id: string): Promise<void> {
    const plugin = this.running.get(id);
    this.running.delete(id);
    this.touched.delete(id);
    this.failures.clear(id);
    if (!plugin) return;
    // Before onunload and without waiting: a plugin that hangs keeps nothing.
    const errors = plugin.registrations.close();
    try {
      await plugin.instance?.onunload();
    } catch (err) {
      errors.unshift(err);
    }
    // Enabled again meanwhile: the failure is not one of the new run.
    if (errors.length > 0 && !this.running.has(id)) this.failures.set(id, errors[0]);
  }

  /** Disables the plugin and enables it with its current files; rejects like `enable`. */
  async reload(manifest: unknown, vaultKey: string): Promise<void> {
    await this.disable(PLUGIN_MANIFEST.parse(manifest).id);
    await this.enable(manifest, vaultKey);
  }

  /** The Obsidian API a plugin touched so far that Nixe does not map, sorted. */
  unmapped(id: string): string[] {
    return [...(this.touched.get(id) ?? [])].sort();
  }

  /** How many undo functions the run of a plugin holds; 0 when it is not enabled. */
  registrationCount(id: string): number {
    return this.running.get(id)?.registrations.size ?? 0;
  }

  /**
   * The globals of Obsidian that plugins read (Calendar: both): `moment`, and the `app` of the
   * plugin enabled last. Returns the undo: the others keep them until the last one is disabled.
   */
  private provideGlobals(app: object): () => void {
    const globals = globalThis as { app?: unknown; moment?: unknown };
    const update = () => {
      const last = this.apps.at(-1);
      if (last) Object.assign(globals, { app: last, moment });
      else {
        delete globals.app;
        delete globals.moment;
      }
    };
    this.apps.push(app);
    update();
    return () => {
      this.apps = this.apps.filter((a) => a !== app);
      update();
    };
  }

  /** Fills in where the daily notes are. */
  private async loadDaily(daily: DailyConfig): Promise<void> {
    // Looked up when needed: the daily notes bring the editor and the settings along.
    Object.assign(daily, await this.injector.get(DailyService).config());
  }

  /** `data.json` of the plugin; null when it has none or its vault is not open any more. */
  private async loadData(id: string, vault: RunVault): Promise<unknown> {
    if (this.workspace.vaultRoot() !== vault.root) return null;
    const text = await backend.pluginDataLoad(vault.key, id);
    return typeof text === "string" ? (JSON.parse(text) as unknown) : null;
  }

  /**
   * Writes after the earlier writes of the plugin; a failed one does not stop the next. After the
   * vault of the run was closed (a save in `onunload`) nothing is written: it would land in the
   * other vault. While the core already has another one open, it refuses the write.
   */
  private saveData(id: string, vault: RunVault, data: unknown): Promise<void> {
    const text = JSON.stringify(data === undefined ? null : data);
    const write = (this.saving.get(id) ?? Promise.resolve())
      .catch(() => {})
      .then(() => {
        if (this.workspace.vaultRoot() === vault.root)
          return backend.pluginDataSave(vault.key, id, text);
        console.warn(`the data of the plugin "${id}" is not saved: its vault is closed`);
        return undefined;
      });
    this.saving.set(id, write);
    // Forget the chain once it is idle.
    void write
      .catch(() => {})
      .then(() => {
        if (this.saving.get(id) === write) this.saving.delete(id);
      });
    return write;
  }

  /** A toast; it is closed when the plugin is disabled. `toasts` are the keys of the run. */
  private notice(
    text: string,
    duration: number | undefined,
    registrations: PluginRegistrations,
    toasts: Set<number>,
  ): NoticeHandle {
    let key: number | null = null;
    const hide = () => {
      if (key === null) return;
      this.messages.remove(key);
      toasts.delete(key);
      key = null;
    };
    const show = (summary: string) => {
      hide();
      // Forgets those that expired or that the user closed.
      const showing = new Set(this.messages.messages().map((m) => m.id));
      for (const old of toasts) if (!showing.has(old)) toasts.delete(old);
      // 0: stays until the user closes it.
      key = this.messages.add(
        duration === 0
          ? { severity: "info", summary, sticky: true }
          : { severity: "info", summary, life: duration ?? NOTICE_MS },
      );
      toasts.add(key);
    };
    // A plugin that is disabled shows nothing more.
    const open = () => !registrations.closed;
    if (open()) show(text);
    return {
      setMessage: (next) => {
        if (open()) show(next);
      },
      hide,
    };
  }

  /**
   * Lists the tab on the page of the plugin in the settings (one section for each tab); the first
   * tab registers the page. Returns the undo that takes the page away.
   */
  private addSettingTab(
    plugin: PluginManifest,
    tab: PluginSettingTabLike,
    tabs: PluginSettingTabLike[],
    settingItems: (
      tab: PluginSettingTabLike,
      failed: (err: unknown) => HxSettingItem,
    ) => HxSettingItem[],
  ): () => void {
    tabs.push(tab);
    // A tab builds its items once, when the page first shows it.
    const built = new Map<PluginSettingTabLike, HxSettingItem[]>();
    const itemsOf = (t: PluginSettingTabLike) => {
      let items = built.get(t);
      if (!items) {
        items = settingItems(t, (err) => ({
          kind: "readonly",
          id: "failed",
          label: $localize`:@@plugins.settings.failed:The settings of the plugin cannot be shown`,
          value: () => commandErrorMessage(err),
        }));
        built.set(t, items);
        for (const item of items) {
          const tooltip = tooltipOf(item);
          if (tooltip) this.tooltips.set(id, item.label, tooltip);
        }
      }
      return items;
    };
    const id = `plugin-${plugin.id}`;
    // The second tab of a plugin joins the page of the first.
    if (tabs.length > 1) return () => {};
    const unregister = this.settings.registerPage({
      id,
      group: SETTINGS_GROUP,
      title: plugin.name,
      sections: () => tabs.map((t, i) => ({ id: `tab-${i}`, items: itemsOf(t) })),
    });
    return () => {
      unregister();
      this.tooltips.remove(id);
      for (const t of tabs) t.hide?.();
    };
  }

  /** Registers a command with Obsidian's id and title: both start with the plugin's. */
  private addCommand(
    plugin: PluginManifest,
    command: ObsidianCommand,
    activeView: () => MarkdownViewLike | null,
  ): () => void {
    const { callback, checkCallback, editorCallback, editorCheckCallback } = command;
    const facade = this.facade;
    // An editor command needs the open note and an editor that shows it.
    const editorOpen = () => activeView() !== null && facade.active();
    const withEditor = <T>(
      use: (editor: ObsidianEditor, view: MarkdownViewLike) => T,
    ): T | undefined => {
      const view = activeView();
      return view ? facade.run((editor) => use(editor, view))?.value : undefined;
    };

    // A plugin without an editor argument edits through MarkdownView.editor: batch it as well.
    const batched = <T>(command: () => T): T => {
      const result = facade.run(command);
      return result ? result.value : command();
    };

    let when: (() => boolean) | undefined;
    let run: () => unknown;
    if (editorCheckCallback) {
      when = () =>
        editorOpen() &&
        canRun((checking) => withEditor((e, v) => editorCheckCallback(checking, e, v)));
      run = () => withEditor((e, v) => editorCheckCallback(false, e, v));
    } else if (editorCallback) {
      when = editorOpen;
      run = () => withEditor((e, v) => editorCallback(e, v));
    } else if (checkCallback) {
      when = () => canRun((checking) => batched(() => checkCallback(checking)));
      run = () => batched(() => checkCallback(false));
    } else if (callback) {
      run = () => batched(() => callback());
    } else {
      return () => {};
    }
    return this.registry.register({
      id: `${plugin.id}:${command.id}`,
      title: `${plugin.name}: ${command.name}`,
      group: "Other",
      when,
      run,
    });
  }
}

/** A failing check hides its command; thrown, it would break the palette for every command. */
function canRun(checkCallback: (checking: boolean) => boolean | void): boolean {
  try {
    return !!checkCallback(true);
  } catch {
    return false;
  }
}

/** Runs the CommonJS shim around the code of a `main.js` and returns its main export. */
function evaluate(run: PluginCode, obsidian: object): unknown {
  const module: { exports: unknown } = { exports: {} };
  const require = (name: string): unknown => {
    if (name === "obsidian") return obsidian;
    throw new Error(`The module "${name}" is not available to plugins`);
  };
  // The global helpers of Obsidian make elements; a settings page has none (domSink).
  const element = () => domSink();
  run(module, module.exports, require, element, element, element);
  const { exports } = module;
  return typeof exports === "object" && exports !== null && "default" in exports
    ? exports.default
    : exports;
}
