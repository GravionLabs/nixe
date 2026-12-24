import { Injectable, effect, inject, signal, untracked } from "@angular/core";

import type { ConflictPair } from "../file/backend";
import { backend } from "../file/backend";
import { DocumentService } from "../file/document.service";
import { EditorService } from "../editor/editor.service";
import { IndexService } from "../index/index.service";
import { joinPath } from "../markdown/paths";
import { TabsService } from "../tabs/tabs.service";
import { WorkspaceService } from "../workspace/workspace.service";
import { GitService } from "./git.service";

/** The sync conflict the open note belongs to, and the ways to settle a conflict. */
@Injectable({ providedIn: "root" })
export class ConflictService {
  private readonly doc = inject(DocumentService);
  private readonly editor = inject(EditorService);
  private readonly index = inject(IndexService);
  private readonly workspace = inject(WorkspaceService);
  private readonly tabs = inject(TabsService);
  private readonly git = inject(GitService);

  /** The pair of the open note; null when it is no part of a conflict. */
  readonly pair = signal<ConflictPair | null>(null);
  /** The two texts of an open merge; null when none is open. */
  readonly merging = signal<{ mine: string; theirs: string } | null>(null);
  private request = 0;
  /** The original the open merge started with, and its text then. */
  private mergeBase: { path: string; text: string } | null = null;

  constructor() {
    effect(() => {
      const path = this.doc.path();
      this.index.revision();
      untracked(() => void this.refresh(path));
    });
  }

  /** True when the open note is the copy (the local version) of the pair. */
  isCopy(): boolean {
    const pair = this.pair();
    return pair !== null && pair.copy === this.doc.path();
  }

  /** The other half of the pair, to open it. */
  other(): string | null {
    const pair = this.pair();
    return pair ? (this.isCopy() ? pair.original : pair.copy) : null;
  }

  async refresh(path: string | null = this.doc.path()): Promise<void> {
    const request = ++this.request;
    let pair: ConflictPair | null = null;
    if (path) {
      try {
        pair = await backend.conflictPair(path);
      } catch {
        pair = null;
      }
    }
    if (request === this.request) this.pair.set(pair);
  }

  async openOther(): Promise<void> {
    const other = this.other();
    if (other) await this.doc.open(other);
  }

  /**
   * Keeps this note's text (`this`) or the other one's (`other`). The original gets the text, the
   * copy moves to `.trash/` and the original is shown.
   */
  async keep(which: "this" | "other"): Promise<void> {
    const path = this.doc.path();
    if (!path || !this.pair()) return;
    // Pending text is written first, so the editor cannot write it over the result.
    await this.editor.handle?.flush();
    const original = await backend.resolveConflict(path, which);
    this.editor.editing.set(false);
    await this.doc.open(original, { addToHistory: false });
    await this.workspace.reloadTree();
    await this.refresh(original);
  }

  /**
   * Settles the pair of these vault-relative paths without opening it: keeps the text of the
   * original or of the copy. The original gets the text and the copy moves to `.trash/`. Pending
   * text of open tabs is written first; throws when that fails.
   */
  async settle(pair: ConflictPair, keep: "original" | "copy"): Promise<void> {
    const root = this.workspace.vaultRoot();
    if (root === null) return;
    const original = joinPath(root, pair.original);
    const copy = joinPath(root, pair.copy);
    for (const { editor } of [...this.tabs.tabsOf(original), ...this.tabs.tabsOf(copy)]) {
      await editor.settling;
      await editor.handle?.flush();
      if (editor.handle?.dirty()) {
        throw new Error(
          $localize`:@@conflict.settle.unsaved:The open note has unsaved text. Save it first.`,
        );
      }
    }
    try {
      // By the copy, so that exactly this pair is settled when the original has several copies.
      await backend.resolveConflict(copy, keep === "copy" ? "this" : "other");
    } finally {
      // Also after a failure: the pair may be gone already.
      await this.workspace.reloadTree();
      await this.git.refresh();
    }
    await this.tabs.onExternalChange(original);
    await this.tabs.onExternalChange(copy);
    await this.refresh();
  }

  /** Opens the side-by-side merge of this note (`mine`) and the other one (`theirs`). */
  async startMerge(): Promise<void> {
    const path = this.doc.path();
    const other = this.other();
    if (!path || !other) return;
    const copyOpen = this.isCopy();
    await this.editor.handle?.flush();
    const [mine, theirs] = await Promise.all([
      backend.readTextFile(path),
      backend.readTextFile(other),
    ]);
    this.mergeBase = copyOpen ? { path: other, text: theirs } : { path, text: mine };
    this.merging.set({ mine, theirs });
  }

  /** Leaves the merge without changing a file. */
  cancelMerge(): void {
    this.merging.set(null);
  }

  /**
   * Writes the merged text to the original, moves the copy to `.trash/` and shows the original.
   * Throws and leaves both files when the original changed since the merge started.
   */
  async saveMerge(text: string): Promise<void> {
    const path = this.doc.path();
    const base = this.mergeBase;
    if (!path || !this.pair() || !base) return;
    await this.doc.writeOver(base.path, base.text, text);
    const original = await backend.resolveConflict(base.path, "this");
    this.merging.set(null);
    this.editor.editing.set(false);
    await this.doc.open(original, { addToHistory: false });
    await this.workspace.reloadTree();
    await this.refresh(original);
  }
}
