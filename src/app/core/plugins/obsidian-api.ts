import { parse as parseYamlText } from "yaml";
import type { HxSettingItem } from "@gravionlabs/helix-desktop";

import type { DailyConfig } from "../daily/daily-core";
import type { ObsidianEditor } from "./editor-facade";
import type {
  MarkdownChild,
  MarkdownCodeBlockProcessor,
  MarkdownPostProcessor,
} from "./plugin-markdown";
import { type PluginSettingTabLike, createSettingsApi } from "./plugin-settings";
import type { PluginLeaf, PluginView, PluginViewCreator } from "./plugin-views";
import type { PluginEventRef } from "./plugin-events";
import type { ObsidianWorkspaceNotes } from "./plugin-workspace";
import { TAbstractFile, TFile, TFolder } from "./vault-files";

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
  /** The open note: a `TFile` when it is in the vault; null when no note is open. */
  activeNote(): { path: string } | null;
  /** What `app.vault` and `app.metadataCache` map. */
  readonly vault: object;
  readonly metadataCache: object;
  /** Where the daily notes are, as the core plugin `daily-notes` of Obsidian tells it. */
  readonly daily: DailyConfig;
  /** What `app.fileManager` maps. */
  readonly fileManager: object;
  /**
   * Shows `el` in a dialog over the app until the returned function runs; `close` is what Escape
   * and the close button of the dialog call.
   */
  showModal(el: HTMLElement, close: () => void): () => void;
  /** The notes part of `app.workspace`. */
  readonly workspace: ObsidianWorkspaceNotes;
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
  /** Registers a type of view until the plugin is disabled. */
  registerView(type: string, creator: PluginViewCreator): void;
  /** A new, empty leaf of the sidebar. */
  createLeaf(): PluginLeaf;
  leavesOfType(type: string): PluginLeaf[];
  detachLeavesOfType(type: string): void;
  /** Shows the view of the leaf in the sidebar. */
  revealLeaf(leaf: PluginLeaf): void;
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
  installStringHelpers();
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

    registerView(type: string, creator: PluginViewCreator): void {
      bridge.registerView(type, creator);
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

  /** The base class of the views of a plugin. */
  class ItemView implements PluginView {
    readonly app: object = app;
    readonly containerEl = document.createElement("div");
    readonly contentEl = document.createElement("div");

    constructor(readonly leaf: PluginLeaf) {
      // As in Obsidian: plugins take the content as `containerEl.children[1]`, after the header.
      this.containerEl.append(document.createElement("div"), this.contentEl);
    }

    /** As `Plugin.registerEvent`: the handler is detached when the plugin is disabled. */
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

    registerInterval(id: number): number {
      bridge.onDisable(() => clearInterval(id));
      return id;
    }

    register(undo: () => unknown): void {
      bridge.onDisable(undo);
    }

    getViewType(): string {
      return "";
    }

    getDisplayText(): string {
      return "";
    }

    onOpen(): unknown {
      return undefined;
    }

    onClose(): unknown {
      return undefined;
    }
  }

  /** A dialog a plugin builds in `contentEl` and `titleEl`; its elements stay as it makes them. */
  class Modal {
    readonly containerEl = document.createElement("div");
    readonly titleEl = document.createElement("div");
    readonly contentEl = document.createElement("div");
    /** Takes the dialog away; null while it is closed. */
    #hide: (() => void) | null = null;

    constructor(readonly app: object) {
      this.containerEl.append(this.titleEl, this.contentEl);
    }

    open(): void {
      if (this.#hide) return;
      this.#hide = bridge.showModal(this.containerEl, () => this.close());
      void this.onOpen();
    }

    close(): void {
      const hide = this.#hide;
      if (!hide) return;
      // First, so that a close inside onClose does nothing.
      this.#hide = null;
      hide();
      void this.onClose();
    }

    onOpen(): unknown {
      return undefined;
    }

    onClose(): unknown {
      return undefined;
    }
  }

  const activeView = (): MarkdownView | null => {
    const file = bridge.activeNote();
    return file === null ? null : new MarkdownView(file);
  };

  const workspace = {
    /** The layout of a note preview is ready at once. */
    onLayoutReady(callback: () => unknown): void {
      void callback();
    },
    getActiveViewOfType(type: unknown): MarkdownView | null {
      return type === MarkdownView ? activeView() : null;
    },
    // Both sides are the sidebar: the right panel belongs to the open note.
    getLeftLeaf: (): PluginLeaf => bridge.createLeaf(),
    getRightLeaf: (): PluginLeaf => bridge.createLeaf(),
    getActiveFile: () => bridge.workspace.getActiveFile(),
    get activeLeaf() {
      return bridge.workspace.activeLeaf();
    },
    openLinkText: (linktext: string, sourcePath: string, newLeaf?: unknown) =>
      bridge.workspace.openLinkText(linktext, sourcePath, newLeaf),
    getLeaf: (newLeaf?: unknown) => bridge.workspace.getLeaf(newLeaf),
    getUnpinnedLeaf: () => bridge.workspace.getUnpinnedLeaf(),
    splitActiveLeaf: (direction?: unknown) => bridge.workspace.splitActiveLeaf(direction),
    on: (name: string, callback: (...args: never[]) => unknown, ctx?: unknown) =>
      bridge.workspace.on(name, callback, ctx),
    offref: (ref: PluginEventRef) => bridge.workspace.offref(ref),
    getLeavesOfType: (type: string): unknown[] =>
      bridge.workspace.getLeavesOfType(type) ?? bridge.leavesOfType(type),
    detachLeavesOfType: (type: string): void => bridge.detachLeavesOfType(type),
    revealLeaf: async (leaf: PluginLeaf): Promise<void> => bridge.revealLeaf(leaf),
  };

  const dailyNotes = { enabled: true, instance: { options: bridge.daily } };
  const internalPlugins = {
    plugins: { "daily-notes": dailyNotes },
    getPluginById: (id: string) => (id === "daily-notes" ? dailyNotes : null),
  };

  const report = bridge.unmapped.bind(bridge);
  const app: object = withStubs(
    {
      workspace: withStubs(workspace, "app.workspace", report),
      vault: withStubs(bridge.vault, "app.vault", report),
      metadataCache: withStubs(bridge.metadataCache, "app.metadataCache", report),
      fileManager: withStubs(bridge.fileManager, "app.fileManager", report),
      internalPlugins: withStubs(internalPlugins, "app.internalPlugins", report),
      // A stub would be true.
      isMobile: false,
    },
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
        parseFrontMatterEntry: { value: parseFrontMatterEntry, enumerable: true },
        ItemView: { value: ItemView, enumerable: true },
        Modal: { value: Modal, enumerable: true },
        Notice: { value: Notice, enumerable: true },
        PluginSettingTab: { value: settings.PluginSettingTab, enumerable: true },
        Setting: { value: settings.Setting, enumerable: true },
        TextComponent: { value: settings.TextComponent, enumerable: true },
        TAbstractFile: { value: TAbstractFile, enumerable: true },
        TFile: { value: TFile, enumerable: true },
        TFolder: { value: TFolder, enumerable: true },
        Vault: { value: Vault, enumerable: true },
        normalizePath: { value: normalizePath, enumerable: true },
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
  "SuggestModal",
  "FuzzySuggestModal",
  "addIcon",
  "setIcon",
  "debounce",
  "requestUrl",
  "sanitizeHTMLToDom",
];

/** Only the static part: the vault itself is `app.vault`. */
const Vault = {
  /** Calls `callback` with the folder and everything below it. */
  recurseChildren(root: TFolder, callback: (file: TAbstractFile) => unknown): void {
    callback(root);
    for (const child of root.children)
      if (child instanceof TFolder) Vault.recurseChildren(child, callback);
      else callback(child);
  },
};

/**
 * `obsidian.parseFrontMatterEntry`: the value of `key` in the front matter, `null` when there is
 * none or the key is missing. A `RegExp` key takes the value of the first key that matches it.
 */
function parseFrontMatterEntry(frontmatter: unknown, key: string | RegExp): unknown {
  if (frontmatter === null || typeof frontmatter !== "object") return null;
  const entries = frontmatter as Record<string, unknown>;
  if (typeof key === "string") return Object.hasOwn(entries, key) ? (entries[key] ?? null) : null;
  const match = Object.keys(entries).find((name) => {
    key.lastIndex = 0;
    return key.test(name);
  });
  return match === undefined ? null : (entries[match] ?? null);
}

/** The path as the vault has it: single `/`, none at the ends; `/` for the vault itself. */
function normalizePath(path: string): string {
  const clean = path
    .replace(/[\u00a0\u202f]/g, " ")
    .replace(/[\\/]+/g, "/")
    .replace(/^\/|\/$/g, "");
  return clean === "" ? "/" : clean.normalize("NFC");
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
 * `String.prototype.contains`, which Obsidian adds to every string and plugins call; the same as
 * `includes`. Added once, and never over a member that exists.
 */
function installStringHelpers(): void {
  const proto = String.prototype as unknown as Record<string, unknown>;
  if ("contains" in proto) return;
  Object.defineProperty(proto, "contains", {
    value: function (this: string, text: string): boolean {
      return this.includes(text);
    },
    configurable: true,
    writable: true,
  });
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
    onClickEvent(
      this: HTMLElement,
      listener: EventListener,
      options?: boolean | AddEventListenerOptions,
    ) {
      this.addEventListener("click", listener, options);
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
