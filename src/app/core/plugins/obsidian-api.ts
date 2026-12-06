import type { ObsidianEditor } from "./editor-facade";
import type {
  MarkdownChild,
  MarkdownCodeBlockProcessor,
  MarkdownPostProcessor,
} from "./plugin-markdown";

/** The part of Obsidian's `manifest.json` the host uses. */
export interface PluginManifest {
  id: string;
  name: string;
  version: string;
}

/** A command as a plugin passes it to `addCommand`. */
export interface ObsidianCommand {
  id: string;
  name: string;
  callback?: () => unknown;
  /** With `true`: can the command run now? With `false`: run it. */
  checkCallback?: (checking: boolean) => boolean | void;
  /** Runs with the editor of the open note; the command is hidden without one. */
  editorCallback?: (editor: ObsidianEditor, view: MarkdownViewLike) => unknown;
  /** Like `checkCallback`, with the editor of the open note; hidden without one. */
  editorCheckCallback?: (
    checking: boolean,
    editor: ObsidianEditor,
    view: MarkdownViewLike,
  ) => boolean | void;
}

/** The view a plugin gets: the open note and its editor. */
export interface MarkdownViewLike {
  file: { path: string };
  editor: ObsidianEditor | undefined;
}

/** What the module asks of Nixe. */
export interface ObsidianBridge {
  addCommand(command: ObsidianCommand): void;
  /** `undo` runs when the plugin is disabled. */
  onDisable(undo: () => unknown): void;
  /** The path of the open note; null when no note is open. */
  activeNote(): string | null;
  /** The editor of the open note; null when none is active. */
  editor(): ObsidianEditor | null;
  /** Registers a post-processor of rendered notes; the plugin's disable undoes it. */
  addPostProcessor(run: MarkdownPostProcessor, order?: number): void;
  /** Registers a processor of the code blocks of `language`; the plugin's disable undoes it. */
  addCodeBlockProcessor(language: string, run: MarkdownCodeBlockProcessor, order?: number): void;
  /** A plugin touched `api` (`app.fileManager.processFrontMatter`), which Nixe does not map. */
  unmapped(api: string): void;
}

/** What `on` of an Obsidian event source returns; `e` is the source. */
export interface ObsidianEventRef {
  e?: { offref?(ref: ObsidianEventRef): void };
}

export interface PluginInstance {
  onload(): unknown;
  onunload(): unknown;
}

export interface ObsidianApi {
  /** What `require("obsidian")` returns. */
  module: object;
  app: object;
  /** The class the main export of every plugin extends. */
  Plugin: new (app: object, manifest: PluginManifest) => PluginInstance;
  /** The view of the open note; null when no Markdown note is open. */
  activeView(): MarkdownViewLike | null;
}

/**
 * The `obsidian` module and the `app` object of one plugin. A member that is not mapped reports
 * itself to the bridge and is a stub that can be extended, called and read further, so a plugin
 * loads although the API is incomplete.
 */
export function createObsidianApi(bridge: ObsidianBridge): ObsidianApi {
  class MarkdownView {
    constructor(readonly file: { path: string }) {}

    /** The editor of the open note; `undefined` once no editor shows it. */
    get editor(): ObsidianEditor | undefined {
      return bridge.editor() ?? undefined;
    }
  }

  /** What a processor adds with `ctx.addChild`: `onload` and `onunload` of a subclass run with it. */
  class MarkdownRenderChild implements MarkdownChild {
    private readonly children: MarkdownChild[] = [];
    private readonly undos: (() => unknown)[] = [];

    constructor(readonly containerEl: HTMLElement) {}

    onload(): unknown {
      return undefined;
    }

    onunload(): unknown {
      return undefined;
    }

    load(): unknown {
      return this.onload();
    }

    unload(): unknown {
      for (const child of this.children.splice(0).reverse()) void child.unload();
      for (const undo of this.undos.splice(0).reverse()) undo();
      return this.onunload();
    }

    addChild<T extends MarkdownChild>(child: T): T {
      this.children.push(child);
      void child.load();
      return child;
    }

    register(undo: () => unknown): void {
      this.undos.push(undo);
    }

    registerDomEvent(
      target: EventTarget,
      type: string,
      handler: EventListener,
      options?: boolean | AddEventListenerOptions,
    ): void {
      target.addEventListener(type, handler, options);
      this.undos.push(() => target.removeEventListener(type, handler, options));
    }
  }

  class Plugin implements PluginInstance {
    constructor(
      readonly app: object,
      readonly manifest: PluginManifest,
    ) {}

    onload(): unknown {
      return undefined;
    }

    onunload(): unknown {
      return undefined;
    }

    /** `undo` runs when the plugin is disabled. */
    register(undo: () => unknown): void {
      bridge.onDisable(undo);
    }

    /** Detaches the handler on disable; a stub of an event source that is not mapped has no ref. */
    registerEvent(ref: ObsidianEventRef | undefined): void {
      bridge.onDisable(() => ref?.e?.offref?.(ref));
    }

    registerDomEvent(
      target: EventTarget,
      type: string,
      handler: EventListener,
      options?: boolean | AddEventListenerOptions,
    ): void {
      target.addEventListener(type, handler, options);
      bridge.onDisable(() => target.removeEventListener(type, handler, options));
    }

    addCommand(command: ObsidianCommand): ObsidianCommand {
      bridge.addCommand(command);
      return command;
    }

    /** Not mapped: null is Obsidian's answer for a plugin without saved data. */
    loadData(): Promise<unknown> {
      bridge.unmapped("Plugin.loadData");
      return Promise.resolve(null);
    }

    saveData(_data: unknown): Promise<void> {
      bridge.unmapped("Plugin.saveData");
      return Promise.resolve();
    }

    addSettingTab(_tab: unknown): void {
      bridge.unmapped("Plugin.addSettingTab");
    }

    /** Runs on every rendered note; `sortOrder` as in Obsidian: lower runs first. */
    registerMarkdownPostProcessor(
      postProcessor: MarkdownPostProcessor,
      sortOrder?: number,
    ): MarkdownPostProcessor {
      bridge.addPostProcessor(postProcessor, sortOrder);
      return postProcessor;
    }

    /** Renders the ```` ```language ```` blocks of notes: `el` replaces the block. */
    registerMarkdownCodeBlockProcessor(
      language: string,
      handler: MarkdownCodeBlockProcessor,
      sortOrder?: number,
    ): MarkdownCodeBlockProcessor {
      bridge.addCodeBlockProcessor(language, handler, sortOrder);
      return handler;
    }

    /** Clears the interval on disable. */
    registerInterval(id: number): number {
      bridge.onDisable(() => clearInterval(id));
      return id;
    }
  }

  const activeView = (): MarkdownView | null => {
    const path = bridge.activeNote();
    return path === null ? null : new MarkdownView({ path });
  };

  const workspace = {
    getActiveViewOfType(type: unknown): MarkdownView | null {
      return type === MarkdownView ? activeView() : null;
    },
  };

  const report = bridge.unmapped.bind(bridge);
  const app = withStubs(
    { workspace: withStubs(workspace, "app.workspace", report) },
    "app",
    report,
  );
  return {
    module: withStubs({ Plugin, MarkdownView, MarkdownRenderChild }, "obsidian", report),
    app,
    Plugin,
    activeView,
  };
}

/** `target`, whose missing members report their path and are stubs themselves. */
function withStubs<T extends object>(target: T, path: string, report: (api: string) => void): T {
  return new Proxy(target, {
    get(object, key, receiver): unknown {
      // `then` stays missing: `await` would take a stub for a promise and never settle.
      if (typeof key === "symbol" || key === "then" || key in object)
        return Reflect.get(object, key, receiver);
      const api = `${path}.${key}`;
      report(api);
      // A plain function, not an arrow: plugin classes extend it.
      return withStubs(function () {}, api, report);
    },
  });
}
