import { Injectable, inject, signal } from "@angular/core";

import { DialogService } from "../../core/dialog/dialog.service";
import { backend } from "../../core/file/backend";
import { NewLinkService } from "../../core/links/new-link.service";
import { basename, joinPath } from "../../core/markdown/paths";
import { TabsService } from "../../core/tabs/tabs.service";
import { VaultOpsService } from "../../core/workspace/vault-ops.service";
import { WorkspaceService } from "../../core/workspace/workspace.service";
import {
  nextColor,
  type CollectionColor,
  type CollectionColors,
} from "../../core/links/collection-colors";
import { LinkActionsService } from "../../core/links/link-actions.service";
import { LinksViewService } from "../../core/links/links-view.service";
import { commandErrorMessage } from "../../core/i18n/command-error";

/** The name being typed in the list of collections. */
export type CollectionEdit =
  /** `parent` is the collection the new one goes into; null for the links folder. */
  { mode: "new"; parent: string | null } | { mode: "rename"; collection: string };

const reasonOf = (err: unknown): string => commandErrorMessage(err);

/** Characters a file system or a link to a note cannot take. */
const INVALID = /[\\/:*?"<>|#^[\]\p{Cc}]/u;

/** The name of a folder that can be a collection, trimmed; throws with what is wrong. */
export function collectionName(typed: string): string {
  const name = typed.trim();
  if (!name)
    throw new Error($localize`:@@links.collection.nameRequired:A collection needs a name.`);
  // A folder that starts with a dot is hidden; Windows drops a dot at the end.
  if (INVALID.test(name) || name.startsWith(".") || name.endsWith(".")) {
    throw new Error(
      $localize`:@@links.collection.nameInvalid:Not a valid name: no \\ / : * ? " < > | # ^ [ ] and no dot at the start or the end.`,
    );
  }
  return name;
}

const parentOf = (collection: string): string =>
  collection.slice(0, Math.max(collection.lastIndexOf("/"), 0));

/** Whether `target` is neither the collection itself nor one of its sub collections. */
export const isOutside = (collection: string, target: string): boolean =>
  target !== collection && !target.startsWith(`${collection}/`);

/** Whether a move of `collection` into `target` (`""`: the links folder) changes anything. */
export const canMoveInto = (collection: string, target: string): boolean =>
  isOutside(collection, target) && parentOf(collection) !== target;

const below = (parent: string, name: string): string => (parent ? `${parent}/${name}` : name);

/**
 * The actions on the collections of the Links view (#681): their colors, create, rename, move and delete,
 * and the drop of a link on one. A collection is named by its path below the links folder.
 */
@Injectable({ providedIn: "root" })
export class CollectionActionsService {
  private readonly dialogs = inject(DialogService);
  private readonly links = inject(LinkActionsService);
  private readonly newLink = inject(NewLinkService);
  private readonly ops = inject(VaultOpsService);
  private readonly tabs = inject(TabsService);
  private readonly view = inject(LinksViewService);
  private readonly workspace = inject(WorkspaceService);

  /** The stored colors; a collection without one has the default color. */
  readonly colors = signal<CollectionColors>({});
  /** The name being typed inline, or null. */
  readonly editing = signal<CollectionEdit | null>(null);
  /** Why the typed name was refused; empty while it is not. */
  readonly editError = signal("");
  /** The collection the dialog "Move collection" is open for, or null. */
  readonly moving = signal<string | null>(null);
  private committing = false;
  /** Counts the reads and writes of the colors: only the newest answer is kept. */
  private request = 0;

  /** Starts a new collection in `parent` (null: the links folder); the parent opens. */
  beginNew(parent: string | null): void {
    if (this.editing()) return;
    if (parent !== null) this.view.setCollapsed(parent, false);
    this.editError.set("");
    this.editing.set({ mode: "new", parent });
  }

  /** Starts the rename of a collection in place. */
  beginRename(collection: string): void {
    if (this.editing()) return;
    this.editError.set("");
    this.editing.set({ mode: "rename", collection });
  }

  /** Ends the edit without a change. */
  cancelEdit(): void {
    this.editing.set(null);
    this.editError.set("");
  }

  /**
   * Applies the typed name to the edit. An empty name cancels a new collection; a refused one
   * keeps the edit open with the reason in `editError`. Returns whether the edit ended.
   */
  async commitEdit(typed: string): Promise<boolean> {
    const edit = this.editing();
    if (!edit || this.committing) return false;
    if (edit.mode === "new" && !typed.trim()) {
      this.cancelEdit();
      return true;
    }
    const root = this.workspace.vaultRoot();
    this.committing = true;
    this.editError.set("");
    try {
      if (edit.mode === "new") await this.create(edit.parent, typed);
      else await this.rename(edit.collection, typed);
      // Another edit may have started meanwhile; only the one that was applied ends.
      if (this.editing() === edit || this.workspace.vaultRoot() !== root) this.cancelEdit();
      return true;
    } catch (err) {
      this.editError.set(commandErrorMessage(err).replace(/^Error: /, ""));
      return false;
    } finally {
      this.committing = false;
    }
  }

  async loadColors(): Promise<void> {
    const request = ++this.request;
    let colors: CollectionColors = {};
    try {
      if (this.workspace.vaultRoot() !== null) colors = (await backend.linkColors()) ?? {};
    } catch {
      // The command log has the failure already; every collection has the default color then.
    }
    if (request === this.request) this.colors.set(colors);
  }

  /** Stores the color of a collection; null stands for the default color. */
  async setColor(collection: string, color: CollectionColor | null): Promise<void> {
    await this.attempt(
      $localize`:@@links.collection.colorFailed:The color of “${collection}:name:” was not stored`,
      async () => {
        const request = ++this.request;
        const colors = await backend.setLinkColor(collection, color);
        if (request === this.request) this.colors.set(colors);
      },
    );
  }

  /**
   * Creates the collection `typed` in `parent`, gives it the next free color and selects it.
   * Rejects, and creates nothing, when the name is invalid or taken. Returns the collection, as
   * its path below the links folder. `open` false leaves the view where it is (a dialog).
   */
  async create(parent: string | null, typed: string, open = true): Promise<string> {
    const name = collectionName(typed);
    const dir = this.absolute(parent ?? "");
    await this.refuseTaken(dir, name);
    await this.ops.createFolder(dir, name);
    const collection = below(parent ?? "", name);
    if (open) {
      // The parents open, so the new collection shows.
      const parts = collection.split("/");
      parts.slice(0, -1).forEach((_, i) => {
        this.view.setCollapsed(parts.slice(0, i + 1).join("/"), false);
      });
      this.view.openCollection(collection);
    }
    await this.loadColors();
    await this.setColor(collection, nextColor(this.colors()));
    return collection;
  }

  /**
   * Renames a collection like a folder of the file tree: the links to its notes are rewritten and
   * the colors follow. False when the user declines that; rejects when it cannot be renamed.
   */
  async rename(collection: string, typed: string): Promise<boolean> {
    const name = collectionName(typed);
    const old = basename(collection);
    if (name === old) return true;
    const path = this.absolute(collection);
    const parent = parentOf(collection);
    // A change of the case alone names the same folder.
    if (name.toLowerCase() !== old.toLowerCase()) {
      await this.refuseTaken(this.absolute(parent), name);
    }
    if ((await this.ops.rename(path, name)) === path) return false;
    this.view.relocate(collection, below(parent, name));
    await this.loadColors();
    return true;
  }

  /**
   * Moves a collection into `target` (`""`: the links folder) like a folder of the file tree: the
   * links to its notes are rewritten, and the colors and the view follow. Nothing happens for the
   * own parent, the collection itself or one of its sub collections. False when the user declines;
   * rejects when it cannot be moved, e.g. a name is taken in the target.
   */
  async move(collection: string, target: string): Promise<boolean> {
    if (!canMoveInto(collection, target)) return true;
    const moved = await this.ops.move([this.absolute(collection)], this.absolute(target));
    if (!moved.length) return false;
    this.view.relocate(collection, below(target, basename(collection)));
    await this.loadColors();
    return true;
  }

  /** The drop of a collection on another one or on the heading; says why it did not move. */
  async dropCollection(collection: string, target: string): Promise<void> {
    try {
      await this.move(collection, target);
    } catch (err) {
      // The message of a taken name says itself that nothing was moved.
      const message = reasonOf(err).replace(/^Error: /, "");
      console.error(message);
      this.tabs.notice.set(message);
    }
  }

  /**
   * Deletes a collection. An empty one goes to the trash of the vault. The content of another one
   * moves into the parent after a question; nothing moves when a name is taken there.
   */
  async delete(collection: string): Promise<void> {
    const root = this.workspace.vaultRoot();
    await this.attempt(
      $localize`:@@links.collection.deleteFailed:“${collection}:name:” was not deleted`,
      async () => {
        const path = this.absolute(collection);
        const parent = parentOf(collection);
        const into = parent || this.newLink.linksFolder();
        const { empty, clashes } = await backend.collectionContents(collection);
        let warning: string | null = null;
        if (empty) {
          warning = await this.ops.trash(path);
        } else {
          if (clashes.length) {
            throw new Error(
              $localize`:@@links.collection.deleteClash:${clashes.join(", ")}:names: already in “${into}:folder:”. Nothing was moved.`,
            );
          }
          const confirmed = await this.dialogs.ask(
            $localize`:@@links.collection.deleteConfirm:Delete the collection “${collection}:name:”? Everything in it moves into “${into}:folder:”, and the links to the moved notes are updated.`,
            {
              title: $localize`:@@links.collection.deleteTitle:Delete collection`,
              okLabel: $localize`:@@links.collection.deleteOk:Delete`,
              kind: "warning",
            },
          );
          // Another vault may be open meanwhile: the path means another folder there.
          if (!confirmed || this.workspace.vaultRoot() !== root) return;
          await this.ops.dissolveCollection(collection);
        }
        this.view.relocate(collection, parent);
        await this.loadColors();
        if (warning) this.tabs.notice.set(warning);
      },
    );
  }

  /**
   * Moves the link note `path` into a collection, or into the links folder itself (`""`), like
   * "Move to collection". Nothing happens when it is there already.
   */
  async drop(path: string, collection: string): Promise<void> {
    const folder = below(this.newLink.linksFolder(), collection).replace(/\/$/, "");
    if (parentOf(path) === folder) return;
    await this.attempt(
      $localize`:@@links.collection.dropFailed:${basename(path)}:name: was not moved`,
      () => this.links.save(path, {}, folder),
    );
  }

  /** Writes the links of a collection as a bookmark file the user chooses. */
  exportCollection(collection: string): Promise<void> {
    return this.links.exportLinks(collection);
  }

  /** The folder of a collection; the links folder itself for `""`. */
  private absolute(collection: string): string {
    const root = this.workspace.vaultRoot();
    if (root === null) throw new Error($localize`:@@links.collection.noVault:No vault is open.`);
    const links = joinPath(root, this.newLink.linksFolder());
    return collection ? joinPath(links, collection) : links;
  }

  /** Also hidden entries and folders without notes take a name; folders ignoring the case. */
  private async refuseTaken(dir: string, name: string): Promise<void> {
    const lower = name.toLowerCase();
    const folders = await backend.listFolders(dir);
    if (
      folders.some((folder) => folder.toLowerCase() === lower) ||
      (await backend.pathExists(joinPath(dir, name)))
    ) {
      throw new Error($localize`:@@links.collection.exists:“${name}:name:” exists already.`);
    }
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
