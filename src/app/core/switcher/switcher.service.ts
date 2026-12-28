import { Injectable, computed, inject, signal } from "@angular/core";

import { backend } from "../file/backend";
import { SettingsService } from "../settings/settings.service";
import { isPdfPath } from "../markdown/paths";
import { WorkspaceService } from "../workspace/workspace.service";
import { WorkspacesService } from "../workspace/workspaces.service";
import type { SwitcherEntry, SwitcherMatch } from "./fuzzy";
import { fileLabel, rank, splitRootFilter } from "./fuzzy";
import { addRecentNote } from "./recent-notes";

const MAX_RESULTS = 50;

/**
 * What the palette finds without a prefix: the notes (vault index) and the PDFs (file list), the
 * recently opened notes first.
 */
@Injectable({ providedIn: "root" })
export class SwitcherService {
  private readonly workspace = inject(WorkspaceService);
  private readonly workspaces = inject(WorkspacesService);
  private readonly settings = inject(SettingsService);

  private readonly entries = signal<SwitcherEntry[]>([]);
  /**
   * The recently opened notes of the current vault (vault-relative paths), newest first. They are kept per vault
   * in the settings, so they survive a restart (#1407).
   */
  readonly recentNotes = computed<readonly string[]>(() => {
    const root = this.workspace.vaultRoot();
    return (root !== null && this.settings.recentNotes()[root]) || [];
  });

  /** The notes and PDFs matching `query`, best first, cut to the list length; empty query: recent notes first. */
  search(query: string): { matches: SwitcherMatch[]; truncated: boolean } {
    const { entries, text } = this.filtered(query);
    const ranked = rank(entries, text, this.recentNotes());
    return { matches: ranked.slice(0, MAX_RESULTS), truncated: ranked.length > MAX_RESULTS };
  }

  /**
   * True when a note or PDF has the name of `query`: file name, path or alias, ignoring case. A
   * typed `.md` counts as the extension of the file. All entries count, not only the listed ones:
   * `search` does not match paths.
   */
  hasNoteNamed(query: string): boolean {
    const { entries, text } = this.filtered(query);
    const wanted = text.toLowerCase();
    const wantedFile = withoutExtension(wanted);
    return entries.some(
      ({ path, aliases }) =>
        [fileLabel(path), withoutExtension(path)].some((n) => n.toLowerCase() === wantedFile) ||
        aliases.some((alias) => alias.toLowerCase() === wanted),
    );
  }

  /** Loads the notes and PDFs of the vault (or of all roots of the workspace). */
  async load(): Promise<void> {
    this.entries.set(await this.loadEntries());
  }

  /** Records an opened note (absolute path); notes outside the vault are ignored. */
  noteOpened(absolutePath: string): void {
    const root = this.workspace.vaultRoot();
    if (!root || !absolutePath.startsWith(`${root}/`)) return;
    const rel = absolutePath.slice(root.length + 1);
    this.settings.recentNotes.update((notes) => addRecentNote(notes, root, rel));
  }

  /** The entries the `root:name` filter of `query` leaves (#117), and the rest of the query. */
  private filtered(query: string): { entries: readonly SwitcherEntry[]; text: string } {
    const { roots, text } = splitRootFilter(query);
    const entries = roots.length
      ? this.entries().filter((e) => e.root && roots.includes(e.root.toLowerCase()))
      : this.entries();
    return { entries, text };
  }

  private async loadEntries(): Promise<SwitcherEntry[]> {
    const [notes, pdfs] = await Promise.all([this.loadNotes(), this.loadPdfs()]);
    return [...notes, ...pdfs];
  }

  private async loadNotes(): Promise<SwitcherEntry[]> {
    try {
      const roots = this.workspaces.searchRoots();
      if (roots) {
        const all = await backend.workspaceNotes(roots);
        if (all.length) return all;
      }
      const notes = await backend.notes();
      if (notes.length) return notes;
    } catch {
      // The index is not ready or unavailable: fall back to the file list without aliases.
    }
    return fileEntries(this.workspace.vaultFiles() ?? [], (p) => /\.md$/iu.test(p));
  }

  /**
   * The PDFs of the file lists (`list_vault_files`, without gitignored and trashed files): the one
   * that resolves wikilinks, or in a workspace one per root. A root that cannot be listed has none.
   */
  private async loadPdfs(): Promise<SwitcherEntry[]> {
    const roots = this.workspaces.searchRoots();
    if (!roots) return fileEntries(this.workspace.vaultFiles() ?? [], isPdfPath);
    const perRoot = await Promise.all(
      roots.map(async ({ path: rootPath, name: root }) => {
        const files = await backend.listVaultFiles(rootPath).catch(() => []);
        return fileEntries(files, isPdfPath).map((entry) => ({ ...entry, root, rootPath }));
      }),
    );
    return perRoot.flat();
  }
}

/** `path` without a trailing `.md`. */
function withoutExtension(path: string): string {
  return path.replace(/\.md$/iu, "");
}

/** The files of `paths` that `wanted` takes, as entries without aliases. */
function fileEntries(paths: readonly string[], wanted: (path: string) => boolean): SwitcherEntry[] {
  return paths.filter(wanted).map((path) => ({ path, title: fileLabel(path), aliases: [] }));
}
