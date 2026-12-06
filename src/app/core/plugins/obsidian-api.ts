import { parse as parseYamlText } from "yaml";
import type { HxSettingItem } from "@gravionlabs/helix-desktop";

import type { ObsidianEditor } from "./editor-facade";
import type {
  MarkdownChild,
  MarkdownCodeBlockProcessor,
  MarkdownPostProcessor,
} from "./plugin-markdown";
import { type PluginSettingTabLike, createSettingsApi } from "./plugin-settings";

/** A toast the plugin can change or close. */
export interface NoticeHandle {
  setMessage(text: string): void;
  hide(): void;
}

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
  /** The saved data of the plugin (`data.json`); null when there is none. */
  loadData(): Promise<unknown>;
  saveData(data: unknown): Promise<void>;
  /** Shows the tab as a page of the settings until the plugin is disabled. */
  addSettingTab(tab: PluginSettingTabLike): void;
  /** Shows a toast; `duration` in ms, 0 until the user closes it, undefined: the default. */
  notice(text: string, duration: number | undefined): NoticeHandle;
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
  /** The items a settings tab shows; `failed` makes the one for a `display` that throws. */
  settingItems(tab: PluginSettingTabLike, failed: (err: unknown) => HxSettingItem): HxSettingItem[];
}

/**
 * The `obsidian` module and the `app` object of one plugin. A member that is not mapped reports
 * itself to the bridge and is a stub that can be extended, called and read further, so a plugin
 * loads although the API is incomplete.
 */
export function createObsidianApi(bridge: ObsidianBridge): ObsidianApi {
  installDomHelpers();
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

    /** The content of `.nixe/plugins/<id>/data.json`; null without the file, as in Obsidian. */
    loadData(): Promise<unknown> {
      return bridge.loadData();
    }

    saveData(data: unknown): Promise<void> {
      return bridge.saveData(data);
    }

    addSettingTab(tab: PluginSettingTabLike): void {
      bridge.addSettingTab(tab);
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

  const settings = createSettingsApi(bridge.unmapped.bind(bridge));

  class Notice {
    private readonly handle: NoticeHandle;

    constructor(message: string | DocumentFragment, duration?: number) {
      this.handle = bridge.notice(
        typeof message === "string" ? message : (message?.textContent ?? ""),
        duration,
      );
    }

    setMessage(message: string | DocumentFragment): this {
      this.handle.setMessage(typeof message === "string" ? message : (message?.textContent ?? ""));
      return this;
    }

    hide(): void {
      this.handle.hide();
    }
  }

  const activeView = (): MarkdownView | null => {
    const path = bridge.activeNote();
    return path === null ? null : new MarkdownView({ path });
  };

  const workspace = {
    /** The layout of a note preview is ready at once. */
    onLayoutReady(callback: () => unknown): void {
      void callback();
    },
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
  // Own properties: esbuild's import helper copies `Object.getOwnPropertyNames(require("obsidian"))`,
  // which the proxy's `get` trap alone does not list. A name a plugin imports is listed here.
  // Getters, so that reading one still reports the name as unmapped.
  const stubs: object = Object.defineProperties(
    {},
    Object.fromEntries(
      STUBBED_EXPORTS.map((name) => [
        name,
        {
          enumerable: true,
          get: () => {
            report(`obsidian.${name}`);
            return withStubs(function () {}, `obsidian.${name}`, report);
          },
        },
      ]),
    ),
  );
  return {
    module: withStubs(
      Object.defineProperties(stubs, {
        Plugin: { value: Plugin, enumerable: true },
        MarkdownView: { value: MarkdownView, enumerable: true },
        MarkdownRenderChild: { value: MarkdownRenderChild, enumerable: true },
        parseYaml: { value: parseYamlText, enumerable: true },
        Notice: { value: Notice, enumerable: true },
        PluginSettingTab: { value: settings.PluginSettingTab, enumerable: true },
        Setting: { value: settings.Setting, enumerable: true },
        TextComponent: { value: settings.TextComponent, enumerable: true },
      }),
      "obsidian",
      report,
    ),
    app,
    Plugin,
    activeView,
    settingItems: settings.itemsOf,
  };
}

/** Exports of `obsidian` that are stubs: classes plugins extend and functions they call at load. */
const STUBBED_EXPORTS = [
  "Component",
  "ItemView",
  "Modal",
  "SuggestModal",
  "FuzzySuggestModal",
  "TFile",
  "TFolder",
  "addIcon",
  "setIcon",
  "debounce",
  "normalizePath",
  "requestUrl",
  "sanitizeHTMLToDom",
];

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

interface ElOptions {
  cls?: string | string[];
  text?: string;
  attr?: Record<string, string | number | boolean | null>;
  title?: string;
  parent?: Node;
  value?: string;
  type?: string;
  href?: string;
  placeholder?: string;
}

function createElement(tag: string, options?: string | ElOptions, callback?: (el: never) => void) {
  const el = document.createElement(tag);
  const o: ElOptions = typeof options === "string" ? { cls: options } : (options ?? {});
  if (o.cls) el.classList.add(...(Array.isArray(o.cls) ? o.cls : o.cls.split(" ")).filter(Boolean));
  if (o.text !== undefined) el.textContent = o.text;
  if (o.title !== undefined) el.title = o.title;
  for (const key of ["value", "type", "href", "placeholder"] as const) {
    if (o[key] !== undefined) el.setAttribute(key, o[key]);
  }
  for (const [name, value] of Object.entries(o.attr ?? {})) {
    if (value !== null) el.setAttribute(name, String(value));
  }
  o.parent?.appendChild(el);
  callback?.(el as never);
  return el;
}

/**
 * The helpers Obsidian puts on every element (`createEl`, `createDiv`, `empty` …) that plugins
 * call on the elements they get; added once, and never over a member that exists.
 */
function installDomHelpers(): void {
  if (typeof HTMLElement === "undefined") return;
  const proto = HTMLElement.prototype as unknown as Record<string, unknown>;
  if (typeof proto["createEl"] === "function") return;
  const helpers: Record<string, unknown> = {
    createEl(
      this: HTMLElement,
      tag: string,
      options?: string | ElOptions,
      cb?: (el: never) => void,
    ) {
      const el = createElement(tag, options, cb);
      if (!(typeof options === "object" && options.parent)) this.appendChild(el);
      return el;
    },
    createDiv(this: HTMLElement, options?: string | ElOptions, cb?: (el: never) => void) {
      return (this as never as { createEl: Function }).createEl("div", options, cb);
    },
    createSpan(this: HTMLElement, options?: string | ElOptions, cb?: (el: never) => void) {
      return (this as never as { createEl: Function }).createEl("span", options, cb);
    },
    empty(this: HTMLElement) {
      this.replaceChildren();
    },
    setText(this: HTMLElement, text: string) {
      this.textContent = text;
    },
    addClass(this: HTMLElement, ...classes: string[]) {
      this.classList.add(...classes);
    },
    addClasses(this: HTMLElement, classes: string[]) {
      this.classList.add(...classes);
    },
    removeClass(this: HTMLElement, ...classes: string[]) {
      this.classList.remove(...classes);
    },
    toggleClass(this: HTMLElement, cls: string, value?: boolean) {
      this.classList.toggle(cls, value);
    },
    hasClass(this: HTMLElement, cls: string) {
      return this.classList.contains(cls);
    },
    setAttr(this: HTMLElement, name: string, value: string | number | boolean | null) {
      if (value === null) this.removeAttribute(name);
      else this.setAttribute(name, String(value));
    },
  };
  for (const [name, fn] of Object.entries(helpers)) {
    if (!(name in proto)) Object.defineProperty(proto, name, { value: fn, configurable: true });
  }
}
