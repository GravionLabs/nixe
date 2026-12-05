import { Injectable, computed, inject, signal } from "@angular/core";
import { ask, save } from "@tauri-apps/plugin-dialog";
import { openUrl } from "@tauri-apps/plugin-opener";

import { backend } from "../../core/file/backend";
import { DocumentService } from "../../core/file/document.service";
import { NoteEditService } from "../../core/file/note-edit.service";
import { NewLinkService } from "../../core/links/new-link.service";
import { basename, joinPath } from "../../core/markdown/paths";
import { TabsService } from "../../core/tabs/tabs.service";
import { VaultOpsService } from "../../core/workspace/vault-ops.service";
import { WorkspaceService } from "../../core/workspace/workspace.service";
import type { LinkItem, LinkStatus } from "./link-list";
import {
  applyLinkChanges,
  readLinkNote,
  setPinnedText,
  type LinkChanges,
  type LinkNote,
} from "./link-note";
import { commandErrorMessage } from "../../core/i18n/command-error";

/** The dialog of a link: all its fields, or only the collection. */
export interface LinkDialog {
  mode: "edit" | "move";
  /** The note, relative to the vault. */
  path: string;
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
  private readonly tabs = inject(TabsService);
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

  open(mode: LinkDialog["mode"], path: string): void {
    if (!this.dialog()) this.dialog.set({ mode, path });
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

  /** Asks, then moves the note and its archive files to the trash of the vault. */
  async delete(link: LinkItem): Promise<void> {
    const root = this.workspace.vaultRoot();
    await this.attempt(`${link.title} was not deleted`, async () => {
      const confirmed = await ask(
        `Delete “${link.title}”? The note and its archive files move to the trash of the vault.`,
        { title: "Delete link", okLabel: "Delete", kind: "warning" },
      );
      // Another vault may be open meanwhile: the path means another note there.
      if (!confirmed || this.workspace.vaultRoot() !== root) return;
      const { link: now } = await this.read(link.path);
      await this.ops.trash(this.absolute(link.path));
      if (!now.archive.length) return;
      const failed = await backend.trashLinkArchive(link.path, now.archive);
      if (failed.length) {
        this.tabs.notice.set(`Archive files of ${link.title} stayed: ${failed.join("; ")}`);
      }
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
