import { Component, computed, inject, signal } from "@angular/core";
import { FormField, disabled, form, submit, validate } from "@angular/forms/signals";
import { HxButton, HxDialog, HxField, HxForm, HxMessage, HxSelect } from "@gravionlabs/helix-ui";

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
  styleUrl: "./collection-move-dialog.component.css",
  imports: [FormField, HxButton, HxDialog, HxField, HxForm, HxMessage, HxSelect],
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
  protected readonly busy = signal(false);
  protected readonly targetField = form(this.target, (target) => {
    disabled(target, () => this.busy());
    validate(target, ({ value }) =>
      canMoveInto(this.collection, value())
        ? undefined
        : {
            kind: "sameFolder",
            message: $localize`:@@links.collection.moveSame:The collection is in this folder already. Choose another one.`,
          },
    );
  });
  protected readonly error = signal("");
  /** Why the collections could not be listed; `""` when they could. */
  protected readonly loadError = signal("");
  protected readonly loading = signal(false);

  constructor() {
    void this.loadFolders();
  }

  protected async loadFolders(): Promise<void> {
    if (!this.root) return;
    this.loading.set(true);
    try {
      this.folders.set(await backend.listFolders(joinPath(this.root, this.links)));
      this.loadError.set("");
    } catch (err) {
      const reason = commandErrorMessage(err).replace(/^Error: /, "");
      this.loadError.set(
        $localize`:@@links.collection.moveLoadFailed:The collections could not be loaded: ${reason}:reason:`,
      );
    } finally {
      this.loading.set(false);
    }
  }

  protected close(): void {
    if (!this.busy()) this.actions.moving.set(null);
  }

  protected async submit(event: Event): Promise<void> {
    event.preventDefault();
    if (this.busy()) return;
    // Marks the field as touched; an invalid one shows why nothing moves.
    await submit(this.targetField, async () => this.move());
  }

  private async move(): Promise<void> {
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
