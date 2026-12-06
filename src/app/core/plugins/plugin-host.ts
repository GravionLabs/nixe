import { Injectable, inject } from "@angular/core";
import { z } from "zod";

import { CommandRegistry } from "../commands/command-registry";
import { EditorService } from "../editor/editor.service";
import { DocumentService } from "../file/document.service";
import { isMarkdownPath } from "../markdown/paths";
import { EditorFacade, type ObsidianEditor } from "./editor-facade";
import {
  type MarkdownViewLike,
  type ObsidianCommand,
  type PluginManifest,
  createObsidianApi,
} from "./obsidian-api";

/** The id prefixes the plugin's commands, so its characters are limited. */
const MANIFEST = z.object({
  id: z.string().regex(/^[\w-]+$/),
  name: z.string().min(1),
  version: z.string().min(1),
});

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

  private readonly loaded = new Set<string>();
  private readonly touched = new Map<string, Set<string>>();

  /**
   * Runs a plugin: `manifest` is its parsed `manifest.json`, `mainJs` the text of its `main.js`.
   * Rejects when one of them is invalid or `onload` fails; the plugin's commands are gone then.
   */
  async load(manifest: unknown, mainJs: string): Promise<void> {
    const parsed = MANIFEST.parse(manifest);
    const { id } = parsed;
    if (this.loaded.has(id)) throw new Error(`The plugin "${id}" is already loaded`);
    this.loaded.add(id);
    const touched = new Set<string>();
    this.touched.set(id, touched);
    const removers: (() => void)[] = [];

    // Set below: a command reads the view when it runs, after the api exists.
    let activeView: () => MarkdownViewLike | null = () => null;
    const api = createObsidianApi({
      addCommand: (command) => removers.push(this.addCommand(parsed, command, () => activeView())),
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
      const instance = new (main as typeof api.Plugin)(api.app, parsed);
      await instance.onload();
    } catch (err) {
      for (const remove of removers) remove();
      this.loaded.delete(id);
      throw err;
    }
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
