import { Injectable, inject } from "@angular/core";

import type { Highlight, HighlightKind } from "../file/backend";
import { backend } from "../file/backend";
import { basename, dirname, joinPath, toSlashes } from "../markdown/paths";
import type { Tab } from "../tabs/tabs.service";
import { TabsService } from "../tabs/tabs.service";
import { uniqueName } from "../workspace/file-ops";
import { positionKey } from "../workspace/reading-root";
import { VaultOpsService } from "../workspace/vault-ops.service";
import { WorkspaceService } from "../workspace/workspace.service";
import { HighlightsService } from "./highlights.service";
import type { PagePositions } from "./highlights-note";
import {
  HIGHLIGHTS_OF,
  highlightsBlock,
  highlightsNoteStem,
  inReadingOrder,
  isHighlightsNoteOf,
  newHighlightsNote,
  updateHighlightsNote,
} from "./highlights-note";
import { commandErrorMessage } from "../i18n/command-error";

/** A source whose highlights go into a note: a book, later a saved link or a PDF. */
export interface HighlightsSource {
  kind: HighlightKind;
  /** The root name and the path relative to it (`locateInRoots`). */
  root: string;
  path: string;
  /** The title of the source; the note is named after it. */
  title: string;
  /** The URL of a saved link, to find its highlights after a move of the note. */
  url?: string | null;
  /**
   * The place of each highlight on its page, for a PDF (#829): the reader reads the page texts, so
   * the note lists the highlights of a page in the order of the text.
   */
  positions?(highlights: readonly Highlight[]): Promise<PagePositions>;
}

/** The messages of *Create note from highlights* (#826). */
export const HIGHLIGHTS_NOTE_MESSAGES = {
  get noVault(): string {
    return $localize`:@@highlights.note.noVault:Open a vault first: the note of the highlights goes there`;
  },
  get none(): string {
    return $localize`:@@highlights.note.none:This source has no highlights: no note was created`;
  },
  get appended(): string {
    return $localize`:@@highlights.note.appended:The highlights note had no complete highlights block (a marker was deleted): a new block was added at the end`;
  },
  get changed(): string {
    return $localize`:@@highlights.note.changed:The highlights note changed on disk while it was written: run the command again`;
  },
  get blocked(): string {
    return $localize`:@@highlights.note.blocked:The highlights note has a change on disk that waits for your choice in the editor`;
  },
};

/**
 * *Create note from highlights* (#826, docs/highlights.md): writes the note of a source with every
 * highlight as a quote, its passage link and its comment, or updates the generated block of that
 * note, and opens it. Only the part between the markers is ever rewritten.
 */
@Injectable({ providedIn: "root" })
export class HighlightsNoteService {
  private readonly workspace = inject(WorkspaceService);
  private readonly vaultOps = inject(VaultOpsService);
  private readonly tabs = inject(TabsService);
  private readonly highlights = inject(HighlightsService);
  /**
   * The notes written in this session, by vault and source key: the index learns of a new or
   * renamed note only after the watcher's debounce, so a second run right away still finds it.
   */
  private readonly written = new Map<string, string>();

  /** Writes or updates the note of `source` and opens it; its path, or null when nothing was written. */
  async createNote(source: HighlightsSource): Promise<string | null> {
    try {
      return await this.write(source);
    } catch (err) {
      this.highlights.notice.set({
        text: $localize`:@@highlights.note.failed:Highlights note not written: ${commandErrorMessage(err)}:detail:`,
        error: true,
      });
      return null;
    }
  }

  private async write(source: HighlightsSource): Promise<string | null> {
    const vault = this.workspace.vaultRoot();
    if (!vault) return this.inform(HIGHLIGHTS_NOTE_MESSAGES.noVault);
    const key = positionKey(source.root, source.path);
    // A failed list throws: an empty block must never replace the highlights of the note.
    const listed = await backend.listHighlights(source.root, source.path, source.url ?? null);
    // A link note found by its URL under an older path is linked at the path it has now (#827).
    const own = listed
      .filter((h) => h.kind === source.kind)
      .map((h) => (source.kind === "link" ? { ...h, root: source.root, path: source.path } : h));
    const ordered = inReadingOrder(own, await source.positions?.(own));
    const existing = await this.find(vault, key);
    if (!existing && ordered.length === 0) return this.inform(HIGHLIGHTS_NOTE_MESSAGES.none);
    const path = existing ?? (await this.newPath(source.title));
    const block = highlightsBlock(ordered, {
      vaultRoot: basename(vault),
      folder: relativeFolder(vault, path),
    });
    if (existing) {
      if (!(await this.update(existing, block))) return null;
    } else {
      await this.create(path, key, block);
    }
    this.written.set(`${vault}\n${key}`, path);
    await this.open(path);
    return path;
  }

  private inform(text: string): null {
    this.highlights.inform(text);
    return null;
  }

  /**
   * The note of the source: through the index by `highlights_of` (also after a rename or a move),
   * else the one written in this session. Each candidate is read to check its frontmatter.
   */
  private async find(vault: string, key: string): Promise<string | null> {
    const matches = await backend.notesByProperty(HIGHLIGHTS_OF, key);
    const candidates = matches.filter((m) => m.value === key).map((m) => joinPath(vault, m.path));
    const recent = this.written.get(`${vault}\n${key}`);
    if (recent) candidates.push(recent);
    for (const path of candidates) {
      const text = await backend.readTextFile(path).catch(() => null);
      if (text !== null && isHighlightsNoteOf(text, key)) return toSlashes(path);
    }
    return null;
  }

  /** `<title> highlights.md`, numbered when taken, in the folder for new notes. */
  private async newPath(title: string): Promise<string> {
    const folder = await this.vaultOps.newNoteFolder();
    await backend.createDir(folder);
    // All files count: a name taken by a hidden file is taken too.
    const taken = await backend
      .listDir(folder, { hidden: [], showAll: true })
      .then((entries) => entries.map((e) => e.name))
      .catch(() => [] as string[]);
    return joinPath(folder, uniqueName(taken, highlightsNoteStem(title), ".md"));
  }

  private async create(path: string, key: string, block: string): Promise<void> {
    await backend.createFile(path);
    await backend.replaceTextFile(path, "", newHighlightsNote(key, block));
    await this.workspace.reloadTree();
  }

  /**
   * Replaces the block of the note at `path`. An editor that holds the note applies the change to
   * its text, unsaved changes included; else the file is replaced only while it holds the text
   * that was read. False after a message when nothing was written.
   */
  private async update(path: string, block: string): Promise<boolean> {
    let appended = false;
    const change = (text: string): string => {
      const result = updateHighlightsNote(text, block);
      appended = result.appended;
      return result.text;
    };
    const editor = this.editorOf(path);
    try {
      if (editor?.handle?.blocked()) {
        this.inform(HIGHLIGHTS_NOTE_MESSAGES.blocked);
        return false;
      }
      if (editor?.handle?.editText) {
        await editor.handle.editText(change);
      } else {
        await editor?.handle?.flush();
        const text = await backend.readTextFile(path);
        const next = change(text);
        if (next !== text) {
          await backend.replaceTextFile(path, text, next);
          await this.tabs.onExternalChange(path);
        }
      }
    } catch (err) {
      this.highlights.notice.set({
        text: $localize`:@@highlights.note.changedWithError:${HIGHLIGHTS_NOTE_MESSAGES.changed}:message: (${commandErrorMessage(err)}:detail:)`,
        error: true,
      });
      return false;
    }
    if (appended) this.inform(HIGHLIGHTS_NOTE_MESSAGES.appended);
    return true;
  }

  /** The editor of a tab that shows the note `path` and holds its text. */
  private editorOf(path: string): Tab["editor"] | null {
    for (const tab of this.tabs.tabsOf(path)) {
      const handle = tab.editor.handle;
      if (handle && (handle.holdsNote?.() ?? true)) return tab.editor;
    }
    return null;
  }

  /** Shows the note: the tab that has it already, else a new tab, so the book stays open. */
  private async open(path: string): Promise<void> {
    for (const pane of this.tabs.panes()) {
      const tab = pane.tabs.find((t) => t.doc.path() === path && t.view() === null);
      if (tab) {
        this.tabs.activate(pane.id, tab.id);
        return;
      }
    }
    await this.tabs.openInNewTab(path);
  }
}

/** The folder of the note `path` relative to the vault, with slashes; empty for the vault root. */
function relativeFolder(vault: string, path: string): string {
  const root = toSlashes(vault).replace(/\/$/, "");
  const dir = toSlashes(dirname(path));
  return dir === root ? "" : dir.startsWith(`${root}/`) ? dir.slice(root.length + 1) : "";
}
