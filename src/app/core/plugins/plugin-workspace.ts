import { Injectable, Injector, effect, inject, untracked } from "@angular/core";

import { type Tab, TabsService } from "../tabs/tabs.service";
import { highlightIdOf } from "../highlights/highlight-link";
import { isMarkdownPath, isPdfPath, isReaderPath, joinPath } from "../markdown/paths";
import { parseWikilinkTarget, resolveWikilink } from "../markdown/wikilink-resolver";
import { WorkspaceService } from "../workspace/workspace.service";
import { WorkspacesService } from "../workspace/workspaces.service";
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
  /** The leaf of the open note; null when the active tab shows none. */
  activeLeaf(): NoteLeaf | null;
  openLinkText(linktext: string, sourcePath: string, newLeaf?: unknown): Promise<void>;
  /** A leaf of the active tab; of a new tab with `true`, `"tab"`, `"split"` or `"window"`. */
  getLeaf(newLeaf?: unknown): NoteLeaf;
  /** The leaf of the active tab (a pinned tab is not mapped). */
  getUnpinnedLeaf(): NoteLeaf;
  /** A leaf of a new tab (a split is not mapped). */
  splitActiveLeaf(direction?: unknown): NoteLeaf;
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
  private readonly workspace = inject(WorkspaceService);
  private readonly injector = inject(Injector);
  private readonly events = new PluginEvents();
  private readonly leaves = new WeakMap<Tab, NoteLeaf>();
  private listeners = 0;
  private stop: (() => void) | null = null;

  api(onDisable: (undo: () => void) => void): ObsidianWorkspaceNotes {
    return {
      getActiveFile: () => this.activeFile(),
      activeLeaf: () => this.activeLeaf(),
      openLinkText: (linktext, sourcePath, newLeaf) =>
        this.openLinkText(linktext, sourcePath, newLeaf),
      getLeaf: (newLeaf) => (isNew(newLeaf) ? this.newLeaf() : this.leafOf(this.tabs.activeTab())),
      getUnpinnedLeaf: () => this.leafOf(this.tabs.activeTab()),
      splitActiveLeaf: () => this.newLeaf(),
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

  /** The tab shows a note of the vault that the vault does not know yet. */
  private pending(tab: Tab): boolean {
    const path = tab.doc.path();
    return (
      path !== null &&
      tab.view() === null &&
      isMarkdownPath(path) &&
      this.vault.holds(path) &&
      this.vault.fileAt(path) === null
    );
  }

  private activeFile(): TFile | null {
    return this.fileOf(this.tabs.activeTab());
  }

  /** Also of a note outside the vault, as `MarkdownView` is. */
  private activeLeaf(): NoteLeaf | null {
    const tab = this.tabs.activeTab();
    const path = tab.doc.path();
    return path !== null && tab.view() === null && isMarkdownPath(path) ? this.leafOf(tab) : null;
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

  /**
   * Opens what a link leads to, as the editor does (`openWikilink`): a `[[Root name:Note]]` link
   * or one of a further root through the workspace, else the unique name of the vault. A note
   * opens in a tab, a PDF or an EPUB book in the reader; any other file, an ambiguous name and a
   * link that leads nowhere open nothing.
   */
  private async openLinkText(
    linktext: string,
    sourcePath: string,
    newLeaf: unknown,
  ): Promise<void> {
    const value = String(linktext);
    // The source text still has the alias or the size of an embed: `[[x.pdf|Title]]`.
    const bare = value.split("|")[0]!;
    const target = isPdfPath(parseWikilinkTarget(bare).note) ? bare : value;
    const { note, heading } = parseWikilinkTarget(target);
    const root = this.workspace.vaultRoot();
    // `[[#Heading]]` leads to a heading of the note `sourcePath` names, as in the editor.
    if (!note) {
      const own = sourcePath && root ? joinPath(root, String(sourcePath)) : null;
      const ownHeading = parseWikilinkTarget(bare).heading;
      if (own !== null && ownHeading && isMarkdownPath(own))
        await this.openNote(own, ownHeading, newLeaf);
      return;
    }
    const source = sourcePath && root ? joinPath(root, String(sourcePath)) : null;
    let path =
      // Looked up when needed: the workspaces start with the app, not with a plugin.
      (await this.injector.get(WorkspacesService).resolveLink(target, source)) ?? null;
    if (path === null) {
      const files = this.workspace.vaultFiles();
      const rel = root && files ? resolveWikilink(target, files) : null;
      path = rel && root ? joinPath(root, rel) : null;
    }
    if (path === null) return;
    if (isReaderPath(path)) {
      const highlight = highlightIdOf(heading);
      const options = highlight ? { highlight } : undefined;
      if (isPdfPath(path))
        await (options ? this.tabs.openPdf(path, options) : this.tabs.openPdf(path));
      else await (options ? this.tabs.openEpub(path, options) : this.tabs.openEpub(path));
    } else if (isMarkdownPath(path)) await this.openNote(path, heading ?? null, newLeaf);
  }

  private async openNote(path: string, anchor: string | null, newLeaf: unknown): Promise<void> {
    if (isNew(newLeaf)) await this.tabs.openInNewTab(path, { anchor });
    else await this.tabs.openPreview(path, { anchor });
  }

  // --- events ---

  private listen(): void {
    if (this.listeners++ > 0) return;
    let tab: Tab | null = null;
    let path: string | null | undefined;
    const ref = effect(
      () => {
        this.vault.revision();
        const active = this.tabs.activeTab();
        // A note that is just created is not in the vault yet: the revision brings it.
        if (this.pending(active)) return;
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
