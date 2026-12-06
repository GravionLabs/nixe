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
}

/** What the module asks of Nixe. */
export interface ObsidianBridge {
  addCommand(command: ObsidianCommand): void;
  /** The path of the open note; null when no note is open. */
  activeNote(): string | null;
  /** A plugin touched `api` (`app.fileManager.processFrontMatter`), which Nixe does not map. */
  unmapped(api: string): void;
}

export interface PluginInstance {
  onload(): unknown;
}

export interface ObsidianApi {
  /** What `require("obsidian")` returns. */
  module: object;
  app: object;
  /** The class the main export of every plugin extends. */
  Plugin: new (app: object, manifest: PluginManifest) => PluginInstance;
}

/**
 * The `obsidian` module and the `app` object of one plugin. A member that is not mapped reports
 * itself to the bridge and is a stub that can be extended, called and read further, so a plugin
 * loads although the API is incomplete.
 */
export function createObsidianApi(bridge: ObsidianBridge): ObsidianApi {
  class MarkdownView {
    constructor(readonly file: { path: string }) {}

    /** Not mapped: plugins take a view without an editor as "nothing to edit". */
    get editor(): undefined {
      bridge.unmapped("MarkdownView.editor");
      return undefined;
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

    /** The interval runs, but nothing clears it: plugins cannot be unloaded yet. */
    registerInterval(id: number): number {
      bridge.unmapped("Plugin.registerInterval");
      return id;
    }
  }

  const workspace = {
    getActiveViewOfType(type: unknown): MarkdownView | null {
      if (type !== MarkdownView) return null;
      const path = bridge.activeNote();
      return path === null ? null : new MarkdownView({ path });
    },
  };

  const report = bridge.unmapped.bind(bridge);
  const app = withStubs(
    { workspace: withStubs(workspace, "app.workspace", report) },
    "app",
    report,
  );
  return { module: withStubs({ Plugin, MarkdownView }, "obsidian", report), app, Plugin };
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
