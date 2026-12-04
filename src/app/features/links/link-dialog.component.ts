import { Component, inject, signal } from "@angular/core";
import {
  HxButton,
  HxChip,
  HxDialog,
  HxField,
  HxInput,
  HxMessage,
  HxSelect,
} from "@gravionlabs/helix-ui";

import { isUrl } from "../../core/capture/capture-core";
import { backend } from "../../core/file/backend";
import { NewLinkService } from "../../core/links/new-link.service";
import { joinPath } from "../../core/markdown/paths";
import { WorkspaceService } from "../../core/workspace/workspace.service";
import { LinkActionsService } from "./link-actions.service";
import type { LinkChanges, LinkNote } from "./link-note";
import { TagInput } from "./tag-input";
import { commandErrorMessage } from "../../core/i18n/command-error";

/** The vault root as an entry of the collection list. */
const ROOT = "/";

const message = (err: unknown): string => commandErrorMessage(err).replace(/^Error: /, "");

/**
 * Dialog "Edit link" (title, URL, description, tags, collection) and, in the mode `move`, "Move to
 * collection". Only what was changed is written.
 */
@Component({
  selector: "app-link-dialog",
  templateUrl: "./link-dialog.component.html",
  styleUrl: "./link-dialog.component.css",
  imports: [HxButton, HxChip, HxDialog, HxField, HxInput, HxMessage, HxSelect],
})
export class LinkDialogComponent {
  private readonly actions = inject(LinkActionsService);
  private readonly newLink = inject(NewLinkService);
  private readonly workspace = inject(WorkspaceService);

  protected readonly request = this.actions.dialog()!;
  /** The vault the dialog was opened in. */
  private readonly root = this.workspace.vaultRoot();

  /** The note as it was read; null while it is read and when that failed. */
  protected readonly note = signal<LinkNote | null>(null);
  protected readonly title = signal("");
  protected readonly url = signal("");
  protected readonly description = signal("");
  protected readonly tagInput = new TagInput();
  protected readonly folder = signal(this.folderOf(this.request.path));
  protected readonly folders = signal<string[]>([this.folder()]);
  protected readonly busy = signal(false);
  protected readonly error = signal("");

  constructor() {
    void this.load();
    void this.loadFolders();
    if (this.request.mode === "edit") void this.tagInput.load();
  }

  private folderOf(path: string): string {
    return path.slice(0, Math.max(path.lastIndexOf("/"), 0)) || ROOT;
  }

  private async load(): Promise<void> {
    try {
      const note = await this.actions.read(this.request.path);
      this.title.set(note.link.title);
      this.url.set(note.address);
      this.description.set(note.link.description);
      this.tagInput.tags.set(note.link.tags);
      this.note.set(note);
    } catch (err) {
      this.error.set(message(err));
    }
  }

  /** The links folder, its sub folders and the folder of the note. */
  private async loadFolders(): Promise<void> {
    if (!this.root) return;
    const links = this.newLink.linksFolder();
    let below: string[] = [];
    try {
      below = await backend.listFolders(joinPath(this.root, links));
    } catch {
      // The command log has the failure already; the other folders stay the choice.
    }
    const folders = [links, ...below.map((folder) => `${links}/${folder}`)];
    const own = this.folderOf(this.request.path);
    this.folders.set(folders.includes(own) ? folders : [own, ...folders]);
  }

  /** The fields that differ from the note. */
  private changes(note: LinkNote): LinkChanges {
    if (this.request.mode === "move") return {};
    const changes: LinkChanges = {};
    const title = this.title().trim();
    const url = this.url().trim();
    const description = this.description().trim();
    const tags = [...this.tagInput.tags()];
    if (title !== note.link.title) changes.title = title;
    if (url !== note.address) changes.url = url;
    if (description !== note.link.description.trim()) changes.description = description;
    if (JSON.stringify(tags) !== JSON.stringify(note.link.tags)) changes.tags = tags;
    return changes;
  }

  protected close(): void {
    if (!this.busy()) this.actions.close();
  }

  protected async submit(event: Event): Promise<void> {
    event.preventDefault();
    const note = this.note();
    if (!note || this.busy()) return;
    if (this.workspace.vaultRoot() !== this.root) return this.actions.close();
    this.tagInput.add();
    const changes = this.changes(note);
    if (changes.title === "") return this.error.set("A link needs a title.");
    if (changes.url !== undefined && !isUrl(changes.url)) {
      return this.error.set(changes.url ? "Not an http or https address." : "A link needs a URL.");
    }
    const folder = this.folder() === ROOT ? "" : this.folder();
    this.error.set("");
    this.busy.set(true);
    try {
      if (await this.actions.save(this.request.path, changes, folder)) this.actions.close();
    } catch (err) {
      this.error.set(message(err));
    } finally {
      this.busy.set(false);
    }
  }
}
