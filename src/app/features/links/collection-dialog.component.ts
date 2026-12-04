import { Component, inject, signal } from "@angular/core";
import { HxButton, HxDialog, HxField, HxInput, HxMessage } from "@gravionlabs/helix-ui";

import { basename } from "../../core/markdown/paths";
import { WorkspaceService } from "../../core/workspace/workspace.service";
import { CollectionActionsService } from "./collection-actions.service";
import { commandErrorMessage } from "../../core/i18n/command-error";

/** The dialog that asks for the name of a new collection, or the new name of one. */
@Component({
  selector: "app-collection-dialog",
  templateUrl: "./collection-dialog.component.html",
  styleUrl: "./collection-dialog.component.css",
  imports: [HxButton, HxDialog, HxField, HxInput, HxMessage],
})
export class CollectionDialogComponent {
  private readonly actions = inject(CollectionActionsService);
  private readonly workspace = inject(WorkspaceService);

  protected readonly request = this.actions.dialog()!;
  /** The vault the dialog was opened in. */
  private readonly root = this.workspace.vaultRoot();
  protected readonly title =
    this.request.mode === "rename"
      ? "Rename collection"
      : this.request.parent === null
        ? "New collection"
        : `New subcollection of ${this.request.parent}`;

  protected readonly name = signal(
    this.request.mode === "rename" ? basename(this.request.collection) : "",
  );
  protected readonly busy = signal(false);
  protected readonly error = signal("");

  protected close(): void {
    if (!this.busy()) this.actions.close();
  }

  protected async submit(event: Event): Promise<void> {
    event.preventDefault();
    if (this.busy()) return;
    if (this.workspace.vaultRoot() !== this.root) return this.actions.close();
    this.error.set("");
    this.busy.set(true);
    try {
      const request = this.request;
      if (request.mode === "new") {
        await this.actions.create(request.parent, this.name());
        this.actions.close();
      } else if (await this.actions.rename(request.collection, this.name())) {
        this.actions.close();
      }
    } catch (err) {
      this.error.set(commandErrorMessage(err).replace(/^Error: /, ""));
    } finally {
      this.busy.set(false);
    }
  }
}
