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
import { CollectionActionsService } from "./collection-actions.service";
import { CollectionChoice } from "./collection-choice";
import { LinksViewService } from "../../core/links/links-view.service";
import { TagInput } from "./tag-input";
import { commandErrorMessage } from "../../core/i18n/command-error";

/** A note that was saved without its page, and why. */
interface Unfetched {
  path: string;
  reason: string;
}

const message = (err: unknown): string => commandErrorMessage(err).replace(/^Error: /, "");

/**
 * Dialog "New link": a URL becomes a link note like with `nixe clip`. A URL that is saved already
 * opens its note; a page that cannot be fetched is saved with the URL and the dialog says why. The
 * dialog closes once the note is written; the archive copies follow in the background.
 */
@Component({
  selector: "app-new-link",
  templateUrl: "./new-link.component.html",
  styleUrl: "./new-link.component.css",
  imports: [HxButton, HxChip, HxDialog, HxField, HxInput, HxMessage, HxProgressBar, HxSelect],
})
export class NewLinkComponent {
  private readonly collections = inject(CollectionActionsService);
  private readonly newLink = inject(NewLinkService);
  private readonly tabs = inject(TabsService);
  private readonly view = inject(LinksViewService);
  private readonly workspace = inject(WorkspaceService);

  protected readonly url = signal(this.newLink.dialog()?.url ?? "");
  protected readonly choice = new CollectionChoice(
    this.collections,
    () => this.newLink.linksFolder(),
    this.newLink.dialog()?.folder ?? this.newLink.linksFolder(),
  );
  protected readonly folders = signal<string[]>([this.choice.folder()]);
  protected readonly options = computed(() => this.choice.options(this.folders()));
  protected readonly tagInput = new TagInput();
  protected readonly description = signal("");
  protected readonly busy = signal(false);
  protected readonly error = signal("");
  protected readonly unfetched = signal<Unfetched | null>(null);

  protected removeTagLabel(tag: string): string {
    return $localize`:@@links.dialog.removeTag:Remove ${tag}:tag:`;
  }

  protected newCollectionHint(): string {
    return $localize`:@@links.dialog.newCollectionHint:In ${this.choice.parent()}:folder:`;
  }

  constructor() {
    if (!this.url()) void this.prefill();
    void this.loadFolders();
    void this.tagInput.load();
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
    if (!this.choice.creating() && !folders.includes(this.choice.folder())) {
      this.choice.folder.set(links);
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
      this.error.set(
        url
          ? $localize`:@@links.dialog.urlInvalid:Not an http or https address.`
          : $localize`:@@links.dialog.urlRequired:A link needs a URL.`,
      );
      return;
    }
    this.tagInput.add();
    this.error.set("");
    this.busy.set(true);
    try {
      // A new collection first: a refused name creates nothing and the note is not written.
      const folder = await this.choice.resolve();
      const saved = await backend.clipLink(root, {
        url,
        tags: [...this.tagInput.tags()],
        folder,
        description: this.description().trim() || null,
      });
      // Another vault is open meanwhile: its tabs and view are not the place for this note.
      if (this.workspace.vaultRoot() !== root) {
        this.newLink.close();
        return;
      }
      if (!saved.created) {
        this.tabs.notice.set(
          $localize`:@@links.paste.alreadySaved:Already saved: ${saved.path.slice(saved.path.lastIndexOf("/") + 1)}:name:`,
        );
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
      // The archive copies are made in the background (`links::queue`).
      if (saved.archiving) {
        this.tabs.notice.set(
          saved.warning
            ? $localize`:@@links.paste.archivingWarning:Saved, archiving… ${saved.warning}:warning:`
            : $localize`:@@links.paste.archiving:Saved, archiving…`,
        );
      } else if (saved.warning) {
        this.tabs.notice.set(
          $localize`:@@links.paste.savedWarning:Link saved. ${saved.warning}:warning:`,
        );
      }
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
