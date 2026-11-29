import { Component, computed, inject, signal } from "@angular/core";
import {
  HxButton,
  HxChip,
  HxDialog,
  HxField,
  HxInput,
  HxMessage,
  HxProgressBar,
  HxSelect,
} from "@gravionlabs/helix-ui";
import { readText } from "@tauri-apps/plugin-clipboard-manager";

import { isUrl } from "../../core/capture/capture-core";
import { backend } from "../../core/file/backend";
import { NewLinkService } from "../../core/links/new-link.service";
import { joinPath } from "../../core/markdown/paths";
import { TabsService } from "../../core/tabs/tabs.service";
import { WorkspaceService } from "../../core/workspace/workspace.service";
import { LinksViewService } from "./links-view.service";

/** A note that was saved without its page, and why. */
interface Unfetched {
  path: string;
  reason: string;
}

const message = (err: unknown): string => String(err).replace(/^Error: /, "");

/**
 * Dialog "New link": a URL becomes a link note like with `nixe clip`. A URL that is saved already
 * opens its note; a page that cannot be fetched is saved with the URL and the dialog says why.
 */
@Component({
  selector: "app-new-link",
  templateUrl: "./new-link.component.html",
  styleUrl: "./new-link.component.css",
  imports: [HxButton, HxChip, HxDialog, HxField, HxInput, HxMessage, HxProgressBar, HxSelect],
})
export class NewLinkComponent {
  private readonly newLink = inject(NewLinkService);
  private readonly tabs = inject(TabsService);
  private readonly view = inject(LinksViewService);
  private readonly workspace = inject(WorkspaceService);

  protected readonly url = signal("");
  protected readonly folder = signal(this.newLink.dialog()?.folder ?? this.newLink.linksFolder());
  protected readonly folders = signal<string[]>([this.folder()]);
  protected readonly tags = signal<readonly string[]>([]);
  /** The text of the tag field that is no tag of the list yet. */
  protected readonly tagText = signal("");
  private readonly vaultTags = signal<readonly string[]>([]);
  protected readonly suggestions = computed(() => {
    const chosen = new Set(this.tags().map((tag) => tag.toLowerCase()));
    return this.vaultTags().filter((tag) => !chosen.has(tag.toLowerCase()));
  });
  protected readonly description = signal("");
  protected readonly busy = signal(false);
  protected readonly error = signal("");
  protected readonly unfetched = signal<Unfetched | null>(null);

  constructor() {
    void this.prefill();
    void this.loadFolders();
    void this.loadTags();
  }

  private async prefill(): Promise<void> {
    try {
      const text = await readText();
      if (text && isUrl(text) && !this.url()) this.url.set(text.trim());
    } catch {
      // An empty clipboard or one without text: the field stays empty.
    }
  }

  /** The links folder and its sub folders; a start folder that is none of them gives the first. */
  private async loadFolders(): Promise<void> {
    const root = this.workspace.vaultRoot();
    if (!root) return;
    const links = this.newLink.linksFolder();
    let below: string[] = [];
    try {
      below = await backend.listFolders(joinPath(root, links));
    } catch {
      // The command log has the failure already; the start folder stays the only choice.
      return;
    }
    const folders = [links, ...below.map((folder) => `${links}/${folder}`)];
    this.folders.set(folders);
    if (!folders.includes(this.folder())) this.folder.set(links);
  }

  private async loadTags(): Promise<void> {
    try {
      this.vaultTags.set((await backend.tags()).map((t) => t.tag));
    } catch {
      // Without the index there is no completion.
    }
  }

  /** Moves the words of the tag field into the list of tags. */
  protected addTags(): void {
    const next = [...this.tags()];
    for (const word of this.tagText().split(/[\s,]+/)) {
      const tag = word.replace(/^#+/, "");
      if (tag && !next.some((t) => t.toLowerCase() === tag.toLowerCase())) next.push(tag);
    }
    this.tags.set(next);
    this.tagText.set("");
  }

  protected removeTag(tag: string): void {
    this.tags.update((tags) => tags.filter((t) => t !== tag));
  }

  /** Enter and the comma take the typed tag; Enter in the empty field saves the link. */
  protected onTagKey(event: KeyboardEvent): void {
    if (event.key === "," || (event.key === "Enter" && this.tagText().trim())) {
      event.preventDefault();
      this.addTags();
    }
  }

  protected close(): void {
    if (!this.busy()) this.newLink.close();
  }

  protected async submit(event: Event): Promise<void> {
    event.preventDefault();
    const root = this.workspace.vaultRoot();
    if (!root || this.busy() || this.unfetched()) return;
    const url = this.url().trim();
    if (!isUrl(url)) {
      this.error.set(url ? "Not an http or https address." : "A link needs a URL.");
      return;
    }
    this.addTags();
    const folder = this.folder();
    this.error.set("");
    this.busy.set(true);
    try {
      const saved = await backend.clipLink(root, {
        url,
        tags: [...this.tags()],
        folder,
        description: this.description().trim() || null,
      });
      // Another vault is open meanwhile: its tabs and view are not the place for this note.
      if (this.workspace.vaultRoot() !== root) {
        this.newLink.close();
        return;
      }
      if (!saved.created) {
        this.tabs.notice.set(`Already saved: ${saved.path.slice(saved.path.lastIndexOf("/") + 1)}`);
        await this.openNote(saved.path);
        return;
      }
      this.showInView(folder);
      // The new note and, with a new folder, the new collection.
      await this.workspace.reloadTree().catch(() => undefined);
      if (saved.fetchError) {
        this.unfetched.set({ path: saved.path, reason: saved.fetchError });
        return;
      }
      if (saved.warning) this.tabs.notice.set(`Link saved. ${saved.warning}`);
      this.newLink.close();
    } catch (err) {
      this.error.set(message(err));
    } finally {
      this.busy.set(false);
    }
  }

  /** Chooses the page of the Links view that shows the new card. */
  private showInView(folder: string): void {
    const links = this.newLink.linksFolder();
    if (folder === links) this.view.open("links");
    else this.view.openCollection(folder.slice(links.length + 1));
    if (this.view.status() === "read") this.view.status.set("unread");
    this.view.search.set("");
  }

  protected async openNote(path: string): Promise<void> {
    this.newLink.close();
    try {
      await this.tabs.openPinned(path);
    } catch (err) {
      this.tabs.notice.set(message(err));
    }
  }
}
