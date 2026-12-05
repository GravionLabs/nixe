import { Injectable, computed, inject, signal } from "@angular/core";
import { save } from "@tauri-apps/plugin-dialog";
import { openUrl } from "@tauri-apps/plugin-opener";

import { PaletteService } from "../../core/commands/palette.service";
import { backend } from "../../core/file/backend";
import type { TrashedArchiveFile } from "../../core/file/backend-vault";
import { DocumentService } from "../../core/file/document.service";
import { NoteEditService } from "../../core/file/note-edit.service";
import { NewLinkService } from "../../core/links/new-link.service";
import { basename, joinPath } from "../../core/markdown/paths";
import { TabsService } from "../../core/tabs/tabs.service";
import { VaultOpsService } from "../../core/workspace/vault-ops.service";
import { VaultUndoService } from "../../core/workspace/vault-undo.service";
import { WorkspaceService } from "../../core/workspace/workspace.service";
import { collectionRows, type LinkItem, type LinkStatus } from "./link-list";
import { moveChoices } from "./link-menu";
import {
  applyLinkChanges,
  readLinkNote,
  setPinnedText,
  addTagText,
  type LinkChanges,
  type LinkNote,
} from "./link-note";
import { changeProperty } from "../../core/markdown/property-change";
import { commandErrorMessage } from "../../core/i18n/command-error";

/** The dialog of a link: all its fields, or only the collection. */
export interface LinkDialog {
  mode: "edit" | "move";
  /** The note, relative to the vault. */
  path: string;
  /** "Move to collection" starts with "New collection…" chosen. */
  create?: boolean;
}

const reasonOf = (err: unknown): string => commandErrorMessage(err);

/**
 * The actions on a saved link (#682), for the menu of a card or row and for the commands of the
 * palette. A failure becomes a notice of the app.
 */
@Injectable({ providedIn: "root" })
export class LinkActionsService {
  private readonly doc = inject(DocumentService);
  private readonly newLink = inject(NewLinkService);
  private readonly notes = inject(NoteEditService);
  private readonly ops = inject(VaultOpsService);
  private readonly palette = inject(PaletteService);
  private readonly tabs = inject(TabsService);
  private readonly undo = inject(VaultUndoService);
  private readonly workspace = inject(WorkspaceService);

  /** The open dialog, or null. */
  readonly dialog = signal<LinkDialog | null>(null);

  /** The link note in the active tab; null for any other tab. */
  readonly activeLink = computed<LinkItem | null>(() => {
    const root = this.workspace.vaultRoot();
    const path = this.doc.path();
    if (root === null || path === null || !path.startsWith(`${root}/`)) return null;
    if (!/\.md$/i.test(path)) return null;
    const relative = path.slice(root.length + 1);
    const note = readLinkNote(relative, this.doc.content(), this.newLink.linksFolder());
    return note?.link ?? null;
  });

  /** Whether a vault is open, so its links can be exported. */
  readonly canExport = computed(() => this.workspace.vaultRoot() !== null);

  open(mode: LinkDialog["mode"], path: string, create = false): void {
    if (!this.dialog()) this.dialog.set({ mode, path, ...(create ? { create } : {}) });
  }

  close(): void {
    this.dialog.set(null);
  }

  /** The link note as it is now, with what an open editor still had to write. */
  async read(path: string): Promise<LinkNote> {
    const absolute = this.absolute(path);
    await Promise.all(this.tabs.tabsOf(absolute).map(async (tab) => tab.editor.handle?.flush()));
    const text = await backend.readTextFile(absolute);
    const note = readLinkNote(path, text, this.newLink.linksFolder());
    if (!note) throw new Error(`${path} is not a link note.`);
    return note;
  }

  /**
   * Asks for a file and writes the link notes as a bookmark file there: all of them, or those of
   * `collection` (below the links folder) and its sub collections. A cancelled dialog writes
   * nothing. The toast counts the links.
   */
  async exportLinks(collection: string | null = null): Promise<void> {
    await this.attempt("The links were not exported", async () => {
      const root = this.workspace.vaultRoot();
      if (root === null) throw new Error("No vault is open.");
      const file = await save({
        title: "Export links as bookmarks",
        defaultPath: `${basename(root)} links.html`,
        filters: [{ name: "Bookmarks", extensions: ["html"] }],
      });
      if (file === null) return;
      const { links, skipped } = await backend.exportLinks(file, collection);
      const left = skipped ? `, ${skipped} without a web address left out` : "";
      this.tabs.notice.set(`Exported ${links} ${links === 1 ? "link" : "links"}${left}.`);
    });
  }

  async setStatus(link: LinkItem, status: LinkStatus): Promise<void> {
    await this.attempt(`${link.title} was not marked ${status}`, async () => {
      await this.notes.editProperty(this.absolute(link.path), "status", () => status);
    });
  }

  async setPinned(link: LinkItem, pinned: boolean): Promise<void> {
    await this.attempt(`${link.title} was not ${pinned ? "pinned" : "unpinned"}`, () =>
      this.notes.editText(this.absolute(link.path), (text) => setPinnedText(text, pinned)),
    );
  }

  /** Marks the links one after the other; the paths of those that failed come back. */
  setStatusOf(links: readonly LinkItem[], status: LinkStatus): Promise<string[]> {
    return this.each(
      links,
      `marked ${status}`,
      (text) => changeProperty(text, "status", () => status).text,
    );
  }

  /** Pins or unpins the links one after the other; the paths of those that failed come back. */
  setPinnedOf(links: readonly LinkItem[], pinned: boolean): Promise<string[]> {
    return this.each(links, pinned ? "pinned" : "unpinned", (text) => setPinnedText(text, pinned));
  }

  /** Adds the tag to the links one after the other; the paths of those that failed come back. */
  addTagTo(links: readonly LinkItem[], tag: string): Promise<string[]> {
    return this.each(links, "tagged", (text) => addTagText(text, tag));
  }

  /**
   * One guarded write per link, as for a single link. The links that cannot be written are named
   * in one notice with their reasons; the others are done.
   */
  private async each(
    links: readonly LinkItem[],
    done: string,
    edit: (text: string) => string,
  ): Promise<string[]> {
    const failed: { link: LinkItem; reason: string }[] = [];
    for (const link of links) {
      try {
        await this.notes.editText(this.absolute(link.path), edit);
      } catch (err) {
        failed.push({ link, reason: reasonOf(err) });
      }
    }
    if (failed.length) {
      const list = failed.map(({ link, reason }) => `${link.title} (${reason})`).join("; ");
      const message = `Not ${done}: ${list}`;
      console.error(message);
      this.tabs.notice.set(message);
    }
    return failed.map(({ link }) => link.path);
  }

  async openOriginal(link: LinkItem): Promise<void> {
    const url = link.url;
    if (!url) return this.tabs.notice.set(`${link.title} has no web address.`);
    await this.attempt(`${url} was not opened`, () => openUrl(url));
  }

  async copyUrl(link: LinkItem): Promise<void> {
    const url = link.url;
    if (!url) return this.tabs.notice.set(`${link.title} has no web address.`);
    await this.attempt("The URL was not copied", () => navigator.clipboard.writeText(url));
  }

  /**
   * Moves the note and its archive files to the trash of the vault without asking. The toast
   * offers Undo, which puts both back; it works in a vault without Git, too.
   */
  async delete(link: LinkItem): Promise<void> {
    const root = this.workspace.vaultRoot();
    await this.attempt(`${link.title} was not deleted`, async () => {
      const { link: now } = await this.read(link.path);
      const trashed = await this.ops.trashRestorable(this.absolute(link.path));
      const archive = now.archive.length
        ? await backend.trashLinkArchive(link.path, now.archive)
        : { trashed: [], failed: [] };
      if (archive.failed.length) {
        this.tabs.notice.set(`Archive files of ${link.title} stayed: ${archive.failed.join("; ")}`);
      }
      this.undo.notice.set({
        text: `Deleted “${link.title}”`,
        undo: true,
        error: false,
        run: () => this.restore(root, link, trashed, archive.trashed),
      });
    });
  }

  /** Undo of `delete`: the note and the archive files that moved with it come back. */
  private async restore(
    root: string | null,
    link: LinkItem,
    trashed: string,
    files: TrashedArchiveFile[],
  ): Promise<void> {
    // Another vault may be open meanwhile: the paths mean other notes there.
    if (this.workspace.vaultRoot() !== root) return;
    await this.attempt(`${link.title} was not restored`, async () => {
      await this.ops.restore(trashed, this.absolute(link.path));
      if (files.length) {
        const failed = await backend.restoreLinkArchive(link.path, files);
        if (failed.length) {
          this.tabs.notice.set(`Archive files of ${link.title} stayed: ${failed.join("; ")}`);
        }
      }
      this.undo.notice.set({
        text: `Restored “${link.title}”`,
        undo: false,
        error: false,
      });
    });
  }

  /**
   * The palette command: a second step lists the links folder and every collection, as the
   * submenu of the link does, and a choice moves the note there at once.
   */
  async pickCollection(link: LinkItem): Promise<void> {
    await this.attempt(`${link.title} was not moved`, async () => {
      const root = this.workspace.vaultRoot();
      const folder = this.newLink.linksFolder();
      const folders = root === null ? [] : await backend.listFolders(joinPath(root, folder));
      this.palette.choose(moveChoices(link, this, folder, collectionRows(folders, [link])));
    });
  }

  /** Moves the link into `folder` (relative to the vault) in place of the dialog. */
  async move(link: LinkItem, folder: string): Promise<void> {
    await this.attempt(`${link.title} was not moved`, async () => {
      await this.save(link.path, {}, folder);
    });
  }

  /**
   * Writes the changes into the frontmatter of the note `path` and puts it into `folder`. A new
   * title renames the note; its archive files go with it. False when the user declines to update
   * the links to the note: nothing is changed then. Rejects when it cannot be stored.
   */
  async save(path: string, changes: LinkChanges, folder: string): Promise<boolean> {
    const { link, address } = await this.read(path);
    const absolute = this.absolute(path);
    const write = async (): Promise<void> => {
      if (Object.keys(changes).length) {
        await this.notes.editText(absolute, (text) => applyLinkChanges(text, changes));
      }
    };
    const to = await backend.linkTarget(
      path,
      folder,
      changes.title ?? null,
      changes.url ?? address,
      link.archive,
    );
    if (to === path) {
      await write();
      return true;
    }
    const target = this.absolute(to);
    if (!(await this.ops.relocate(absolute, target, write))) return false;
    if (!link.archive.length) return true;
    // The note has moved: what fails from here on is reported, not thrown.
    await this.attempt(`The archive of ${link.title} did not follow the note`, async () => {
      const { files, failed } = await backend.moveLinkArchive(path, to, link.archive);
      await this.notes.editProperty(target, "archive", () => files);
      if (failed.length) throw new Error(failed.join("; "));
    });
    return true;
  }

  /**
   * Gives the link a new title in place (#973): what the dialog does for a title. A failure
   * becomes a notice; a declined update of the links changes nothing.
   */
  async rename(link: LinkItem, title: string, folder: string): Promise<void> {
    await this.attempt(`${link.title} was not renamed`, async () => {
      await this.save(link.path, { title }, folder);
    });
  }

  private absolute(path: string): string {
    const root = this.workspace.vaultRoot();
    if (root === null) throw new Error("No vault is open.");
    return joinPath(root, path);
  }

  private async attempt(failure: string, action: () => Promise<unknown>): Promise<void> {
    try {
      await action();
    } catch (err) {
      const message = `${failure}: ${reasonOf(err)}`;
      console.error(message);
      this.tabs.notice.set(message);
    }
  }
}
