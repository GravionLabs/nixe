import { Injectable, Injector, effect, inject, untracked } from "@angular/core";

import { type Tab, TabsService } from "../tabs/tabs.service";
import { parseWikilinkTarget } from "../markdown/wikilink-resolver";
import { type PluginEventRef, PluginEvents } from "./plugin-events";
import { PluginVault } from "./plugin-vault";
import type { TFile } from "./vault-files";

type Handler = (...args: never[]) => unknown;

/** A place a note is shown in (Obsidian's `WorkspaceLeaf` of a note): one tab of Nixe. */
export interface NoteLeaf {
  /** The view of the note the leaf shows; null while it shows no note of the vault. */
  readonly view: { readonly file: TFile } | null;
  /** Shows the note in the leaf; a leaf of a new tab opens its tab then. */
  openFile(file: TFile): Promise<void>;
}

/** The notes part of `app.workspace` of a plugin. */
export interface ObsidianWorkspaceNotes {
  getActiveFile(): TFile | null;
  openLinkText(linktext: string, sourcePath: string, newLeaf?: unknown): Promise<void>;
  /** A leaf of the active tab; of a new tab with `true`, `"tab"`, `"split"` or `"window"`. */
  getLeaf(newLeaf?: unknown): NoteLeaf;
  getLeavesOfType(type: string): NoteLeaf[] | null;
  on(name: string, callback: Handler, ctx?: unknown): PluginEventRef;
  offref(ref: PluginEventRef): void;
}

/**
 * `app.workspace` for notes (docs/plugins.md): the active note, opening notes and the events
 * `file-open` and `active-leaf-change`. A leaf is a tab; splits, pinned leaves and the layout are
 * not mapped. The tabs are watched only while a plugin listens.
 */
@Injectable({ providedIn: "root" })
export class PluginWorkspace {
  private readonly tabs = inject(TabsService);
  private readonly vault = inject(PluginVault);
  private readonly injector = inject(Injector);
  private readonly events = new PluginEvents();
  private readonly leaves = new WeakMap<Tab, NoteLeaf>();
  private listeners = 0;
  private stop: (() => void) | null = null;

  api(onDisable: (undo: () => void) => void): ObsidianWorkspaceNotes {
    return {
      getActiveFile: () => this.activeFile(),
      openLinkText: (linktext, sourcePath, newLeaf) =>
        this.openLinkText(linktext, sourcePath, newLeaf),
      getLeaf: (newLeaf) => (isNew(newLeaf) ? this.newLeaf() : this.leafOf(this.tabs.activeTab())),
      getLeavesOfType: (type) =>
        type === "markdown"
          ? this.tabs
              .panes()
              .flatMap((p) => p.tabs)
              .filter((t) => this.fileOf(t) !== null)
              .map((t) => this.leafOf(t))
          : null,
      on: (name, callback, ctx) => {
        const ref = this.events.on(name, callback, ctx);
        this.listen();
        let on = true;
        onDisable(() => {
          if (!on) return;
          on = false;
          this.events.offref(ref);
          this.unlisten();
        });
        return ref;
      },
      offref: (ref) => this.events.offref(ref),
    };
  }

  /** The leaf of a tab; a leaf of a new tab opens one. */
  private leafOf(tab: Tab): NoteLeaf {
    let leaf = this.leaves.get(tab);
    if (!leaf) {
      const fileOf = () => this.fileOf(tab);
      leaf = {
        get view() {
          const file = fileOf();
          return file ? { file } : null;
        },
        openFile: (file) => this.show(file, tab),
      };
      this.leaves.set(tab, leaf);
    }
    return leaf;
  }

  private newLeaf(): NoteLeaf {
    return { view: null, openFile: (file) => this.show(file, null) };
  }

  private fileOf(tab: Tab): TFile | null {
    const path = tab.doc.path();
    return path !== null && tab.view() === null ? this.vault.fileAt(path) : null;
  }

  private activeFile(): TFile | null {
    return this.fileOf(this.tabs.activeTab());
  }

  private async show(file: TFile, tab: Tab | null, anchor: string | null = null): Promise<void> {
    const path = this.vault.absolutePath(file);
    if (path === null) throw new Error(`Not a file of the vault: ${String(file?.path)}`);
    if (tab) {
      const pane = this.tabs.panes().find((p) => p.tabs.includes(tab));
      if (pane) this.tabs.activate(pane.id, tab.id);
      await this.tabs.openPreview(path, { anchor });
    } else await this.tabs.openInNewTab(path, { anchor });
  }

  /** Opens the note a link leads to, as the editor does; a link that leads nowhere opens nothing. */
  private async openLinkText(
    linktext: string,
    sourcePath: string,
    newLeaf: unknown,
  ): Promise<void> {
    const { heading } = parseWikilinkTarget(String(linktext));
    const file = this.vault.resolveLink(String(linktext), String(sourcePath ?? ""));
    if (!file) return;
    await this.show(file, isNew(newLeaf) ? null : this.tabs.activeTab(), heading);
  }

  // --- events ---

  private listen(): void {
    if (this.listeners++ > 0) return;
    let tab: Tab | null = null;
    let path: string | null | undefined;
    const ref = effect(
      () => {
        const active = this.tabs.activeTab();
        const current = this.fileOf(active)?.path ?? null;
        untracked(() => {
          const first = path === undefined;
          const changedTab = active !== tab;
          const changedFile = current !== path;
          tab = active;
          path = current;
          if (first) return;
          if (changedTab) this.events.trigger("active-leaf-change", this.leafOf(active));
          if (changedFile) this.events.trigger("file-open", this.activeFile());
        });
      },
      { injector: this.injector },
    );
    this.stop = () => ref.destroy();
  }

  private unlisten(): void {
    if (--this.listeners > 0) return;
    this.stop?.();
    this.stop = null;
  }
}

/** Obsidian's `newLeaf`: `true` or the name of a place opens a new tab, `false` the active one. */
function isNew(newLeaf: unknown): boolean {
  return newLeaf === true || newLeaf === "tab" || newLeaf === "split" || newLeaf === "window";
}
