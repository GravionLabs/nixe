import { Injectable, inject } from "@angular/core";

import { CommandRegistry } from "../commands/command-registry";
import { EditorService } from "../editor/editor.service";
import { DocumentService } from "../file/document.service";
import { isMarkdownPath } from "../markdown/paths";
import { EditorFacade, type ObsidianEditor } from "./editor-facade";
import {
  type MarkdownViewLike,
  type ObsidianCommand,
  type PluginInstance,
  type PluginManifest,
  createObsidianApi,
} from "./obsidian-api";
import { PLUGIN_MANIFEST } from "./plugin-discovery";
import { PluginFailures } from "./plugin-failures";
import { PluginMarkdown } from "./plugin-markdown";
import { PluginRegistrations } from "./plugin-registrations";

/** One run of a plugin, from `enable` to `disable`. */
interface RunningPlugin {
  readonly registrations: PluginRegistrations;
  /** Null until `main.js` ran. */
  instance: PluginInstance | null;
}

/**
 * Loads plugins written for Obsidian (docs/plugins.md). A plugin runs with the full access of the
 * app; nothing in the app calls the host yet.
 */
@Injectable({ providedIn: "root" })
export class PluginHost {
  private readonly registry = inject(CommandRegistry);
  private readonly doc = inject(DocumentService);
  private readonly editorService = inject(EditorService);
  private readonly facade = new EditorFacade(() => this.editorService.handle?.view?.() ?? null);

  private readonly failures = inject(PluginFailures);
  private readonly markdown = inject(PluginMarkdown);

  /** The enabled plugins by id, also while their `onload` is pending. */
  private readonly running = new Map<string, RunningPlugin>();
  private readonly touched = new Map<string, Set<string>>();

  /**
   * Runs a plugin: `manifest` is its parsed `manifest.json`, `mainJs` the text of its `main.js`.
   * Rejects when one of them is invalid, `onload` fails or the plugin is disabled meanwhile;
   * nothing it registered is left then.
   */
  async enable(manifest: unknown, mainJs: string): Promise<void> {
    const parsed = PLUGIN_MANIFEST.parse(manifest);
    const { id } = parsed;
    if (this.running.has(id)) throw new Error(`The plugin "${id}" is already enabled`);
    const registrations = new PluginRegistrations();
    const plugin: RunningPlugin = { registrations, instance: null };
    this.running.set(id, plugin);
    this.failures.clear(id);
    const touched = new Set<string>();
    this.touched.set(id, touched);

    // Set below: a command reads the view when it runs, after the api exists.
    let activeView: () => MarkdownViewLike | null = () => null;
    const api = createObsidianApi({
      addCommand: (command) => {
        if (registrations.closed) return;
        registrations.add(this.addCommand(parsed, command, () => activeView()));
      },
      addPostProcessor: (run, order) =>
        registrations.add(this.markdown.addPostProcessor(id, run, order)),
      addCodeBlockProcessor: (language, run, order) =>
        registrations.add(this.markdown.addCodeBlockProcessor(id, language, run, order)),
      onDisable: (undo) => registrations.add(undo),
      editor: () => (this.facade.active() ? this.facade : null),
      activeNote: () => {
        const path = this.doc.path();
        return path !== null && isMarkdownPath(path) ? path : null;
      },
      unmapped: (name) => touched.add(name),
    });
    activeView = () => api.activeView();
    try {
      const main = evaluate(mainJs, api.module);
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

  /** Disables the plugin and enables it with the given files; rejects like `enable`. */
  async reload(manifest: unknown, mainJs: string): Promise<void> {
    await this.disable(PLUGIN_MANIFEST.parse(manifest).id);
    await this.enable(manifest, mainJs);
  }

  /** The Obsidian API a plugin touched so far that Nixe does not map, sorted. */
  unmapped(id: string): string[] {
    return [...(this.touched.get(id) ?? [])].sort();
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

/**
 * Runs a CommonJS `main.js` and returns its main export. The CSP of the packaged app
 * (`script-src 'self'`) refuses `new Function`: how plugins get past it is still open.
 */
function evaluate(mainJs: string, obsidian: object): unknown {
  const module: { exports: unknown } = { exports: {} };
  const require = (name: string): unknown => {
    if (name === "obsidian") return obsidian;
    throw new Error(`The module "${name}" is not available to plugins`);
  };
  // oxlint-disable-next-line typescript/no-implied-eval -- running the plugin's code is the purpose
  const run = new Function("module", "exports", "require", mainJs) as (
    m: typeof module,
    exports: unknown,
    req: typeof require,
  ) => void;
  run(module, module.exports, require);
  const { exports } = module;
  return typeof exports === "object" && exports !== null && "default" in exports
    ? exports.default
    : exports;
}
