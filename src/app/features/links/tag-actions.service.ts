import { Injectable, inject, signal } from "@angular/core";
import { ask } from "@tauri-apps/plugin-dialog";

import { backend } from "../../core/file/backend";
import { NoteEditService } from "../../core/file/note-edit.service";
import { commandErrorMessage } from "../../core/i18n/command-error";
import { joinPath } from "../../core/markdown/paths";
import type { PropertyChange } from "../../core/markdown/property-change";
import { TabsService } from "../../core/tabs/tabs.service";
import { VaultUndoService } from "../../core/workspace/vault-undo.service";
import { WorkspaceService } from "../../core/workspace/workspace.service";
import { cellItems } from "../bases/cell-edit";
import type { LinkItem } from "./link-list";
import { LinksViewService } from "./links-view.service";

const plain = (item: unknown): string => String(item).replace(/^#/, "");

/** The name of a tag, trimmed; throws with what is wrong. */
export function tagName(typed: string): string {
  const name = typed.trim().replace(/^#/, "");
  if (!name) throw new Error("A tag needs a name.");
  if (/[\s,]/.test(name)) throw new Error("A tag has no spaces or commas.");
  return name;
}

/**
 * The change of `tags` that renames `tag` (without regard to case) to `to`; `to` null removes it.
 * A tag that exists under the new name already is merged: each tag stays once, at its first place.
 */
export function tagChange(tag: string, to: string | null): PropertyChange {
  const old = tag.toLowerCase();
  return (current) => {
    const items = cellItems("tags", current);
    if (!items.some((item) => plain(item).toLowerCase() === old)) return current;
    const seen = new Set<string>();
    const next: unknown[] = [];
    for (const item of items) {
      const isOld = plain(item).toLowerCase() === old;
      if (isOld && to === null) continue;
      const value = isOld ? to : item;
      const key = plain(value).toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      next.push(value);
    }
    return next;
  };
}

/** Whether the link has the tag, without regard to case. */
const hasTag = (link: LinkItem, tag: string): boolean =>
  link.tags.some((t) => t.toLowerCase() === tag.toLowerCase());

/**
 * Rename and remove a tag in the navigation column of the Links view (#1012): the `tags` of every
 * link note that has it are rewritten through the guarded write of cell editing, in a Git vault
 * as one commit that Undo takes back. Only link notes change; one that cannot be written is
 * named and skipped.
 */
@Injectable({ providedIn: "root" })
export class TagActionsService {
  private readonly notes = inject(NoteEditService);
  private readonly tabs = inject(TabsService);
  private readonly undo = inject(VaultUndoService);
  private readonly view = inject(LinksViewService);
  private readonly workspace = inject(WorkspaceService);

  /** The tag whose name is being typed in place, or null. */
  readonly editing = signal<string | null>(null);
  /** Why the typed name was refused; empty while it is not. */
  readonly editError = signal("");
  private running = false;

  beginRename(tag: string): void {
    if (this.editing()) return;
    this.editError.set("");
    this.editing.set(tag);
  }

  cancelEdit(): void {
    this.editing.set(null);
    this.editError.set("");
  }

  /**
   * Applies the typed name to the tag being edited. A refused name keeps the edit open with the
   * reason in `editError`. Returns whether the edit ended.
   */
  async commitEdit(typed: string, links: readonly LinkItem[]): Promise<boolean> {
    const tag = this.editing();
    if (tag === null || this.running) return false;
    this.editError.set("");
    try {
      const name = tagName(typed);
      if (name === tag) {
        this.cancelEdit();
        return true;
      }
      this.editing.set(null);
      await this.rename(tag, name, links);
      return true;
    } catch (err) {
      this.editError.set(commandErrorMessage(err).replace(/^Error: /, ""));
      return false;
    }
  }

  /** Gives the tag a new name in every link that has it; an existing tag of that name merges. */
  async rename(tag: string, to: string, links: readonly LinkItem[]): Promise<void> {
    const name = tagName(to);
    const count = links.filter((link) => hasTag(link, tag)).length;
    const wasOpen = this.view.tag()?.toLowerCase() === tag.toLowerCase();
    const done = await this.apply(tag, name, links, `tags: ${tag} -> ${name}, ${count} links`);
    if (done && wasOpen) this.view.openTag(name);
  }

  /** Asks, then removes the tag from every link that has it. */
  async remove(tag: string, links: readonly LinkItem[]): Promise<void> {
    const count = links.filter((link) => hasTag(link, tag)).length;
    if (!count) return;
    const confirmed = await ask(
      `Remove the tag “${tag}” from ${count} ${count === 1 ? "link" : "links"}?`,
      { title: "Remove tag", okLabel: "Remove", kind: "warning" },
    );
    if (!confirmed) return;
    await this.apply(tag, null, links, `tags: remove ${tag}, ${count} links`);
  }

  /** The notes are changed one by one; the commit holds those that were written. */
  private async apply(
    tag: string,
    to: string | null,
    links: readonly LinkItem[],
    summary: string,
  ): Promise<boolean> {
    if (this.running) return false;
    const root = this.workspace.vaultRoot();
    const affected = links.filter((link) => hasTag(link, tag));
    if (root === null || !affected.length) return false;
    this.running = true;
    try {
      // The open edits are committed first, so the commit holds nothing but this operation.
      const git = await backend.gitCheckpoint("tag change", this.undo.author());
      const change = tagChange(tag, to);
      const written: string[] = [];
      const skipped: string[] = [];
      for (const link of affected) {
        try {
          await this.notes.editProperty(joinPath(root, link.path), "tags", change);
          written.push(link.path);
        } catch (err) {
          skipped.push(`${link.path} (${commandErrorMessage(err).replace(/^Error: /, "")})`);
        }
      }
      if (this.workspace.vaultRoot() !== root) return false;
      if (git && written.length) {
        await backend.gitCommitOperation("tags", summary, written, this.undo.author());
      }
      if (skipped.length) {
        const message = `Not changed: ${skipped.join("; ")}`;
        console.error(message);
        this.tabs.notice.set(message);
      }
      if (git && written.length) await this.undo.offer();
      else if (written.length) this.tabs.notice.set(`Changed ${written.length} links.`);
      return written.length > 0;
    } catch (err) {
      const message = `The tag “${tag}” was not changed: ${commandErrorMessage(err)}`;
      console.error(message);
      this.tabs.notice.set(message);
      return false;
    } finally {
      this.running = false;
    }
  }
}
