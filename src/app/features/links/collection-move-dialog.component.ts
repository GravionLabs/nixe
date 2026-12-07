import { Component, computed, inject, signal } from "@angular/core";
import { HxButton, HxDialog, HxField, HxMessage, HxSelect } from "@gravionlabs/helix-ui";

import { backend } from "../../core/file/backend";
import { commandErrorMessage } from "../../core/i18n/command-error";
import { NewLinkService } from "../../core/links/new-link.service";
import { basename, joinPath } from "../../core/markdown/paths";
import { WorkspaceService } from "../../core/workspace/workspace.service";
import { CollectionActionsService, canMoveInto, isOutside } from "./collection-actions.service";
import type { CollectionOption } from "./collection-choice";

/**
 * Dialog "Move collection" (#1002): the links folder and every collection but the moved one and its
 * sub collections. It starts with the folder the collection is in.
 */
@Component({
  selector: "app-collection-move-dialog",
  templateUrl: "./collection-move-dialog.component.html",
  imports: [HxButton, HxDialog, HxField, HxMessage, HxSelect],
})
export class CollectionMoveDialogComponent {
  private readonly actions = inject(CollectionActionsService);
  private readonly newLink = inject(NewLinkService);
  private readonly workspace = inject(WorkspaceService);

  /** The collection to move, as its path below the links folder. */
  private readonly collection = this.actions.moving()!;
  /** The vault the dialog was opened in. */
  private readonly root = this.workspace.vaultRoot();
  private readonly links = this.newLink.linksFolder();

  protected readonly header = $localize`:@@links.collection.moveHeader:Move “${basename(this.collection)}:name:”`;
  protected readonly label = $localize`:@@links.collection.moveTarget:Move into`;
  /** The chosen target, below the links folder; `""` is the links folder itself. */
  protected readonly target = signal(
    this.collection.slice(0, Math.max(this.collection.lastIndexOf("/"), 0)),
  );
  private readonly folders = signal<readonly string[]>([]);
  protected readonly options = computed<CollectionOption[]>(() =>
    ["", ...this.folders()]
      .filter((folder) => isOutside(this.collection, folder))
      .map((folder) => ({
        label: folder ? `${this.links}/${folder}` : this.links,
        value: folder,
      })),
  );
  protected readonly changes = computed(() => canMoveInto(this.collection, this.target()));
  protected readonly busy = signal(false);
  protected readonly error = signal("");

  constructor() {
    void this.loadFolders();
  }

  private async loadFolders(): Promise<void> {
    if (!this.root) return;
    try {
      this.folders.set(await backend.listFolders(joinPath(this.root, this.links)));
    } catch (err) {
      this.error.set(commandErrorMessage(err));
    }
  }

  protected close(): void {
    if (!this.busy()) this.actions.moving.set(null);
  }

  protected async submit(event: Event): Promise<void> {
    event.preventDefault();
    if (this.busy() || !this.changes()) return;
    if (this.workspace.vaultRoot() !== this.root) return this.close();
    this.error.set("");
    this.busy.set(true);
    try {
      // A declined question about the links keeps the dialog open.
      if (await this.actions.move(this.collection, this.target())) this.actions.moving.set(null);
    } catch (err) {
      this.error.set(commandErrorMessage(err).replace(/^Error: /, ""));
    } finally {
      this.busy.set(false);
    }
  }
}
