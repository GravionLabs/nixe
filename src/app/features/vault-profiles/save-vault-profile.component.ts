import { Component, type OnInit, inject, signal } from "@angular/core";
import { FormField, form, submit, validate } from "@angular/forms/signals";
import {
  HxButton,
  HxConfirmationService,
  HxDialog,
  HxField,
  HxForm,
  HxInput,
  HxMessage,
  HxSkeleton,
} from "@gravionlabs/helix-ui";

import type { VaultProfileContents } from "../../core/file/backend";
import { commandErrorMessage, commandErrorOf, errorDetail } from "../../core/i18n/command-error";
import { VaultProfilesService, profileIdError } from "../../core/workspace/vault-profiles.service";

/**
 * Dialog of `Save vault as profile…` (#1244): lists what the profile of the open vault will hold,
 * asks for id and name and saves it as an own profile.
 */
@Component({
  selector: "app-save-vault-profile",
  templateUrl: "./save-vault-profile.component.html",
  styleUrl: "./save-vault-profile.component.css",
  imports: [FormField, HxButton, HxDialog, HxField, HxForm, HxInput, HxMessage, HxSkeleton],
})
export class SaveVaultProfileComponent implements OnInit {
  private readonly service = inject(VaultProfilesService);
  private readonly confirmation = inject(HxConfirmationService);

  protected readonly contents = signal<VaultProfileContents | null>(null);
  protected readonly loading = signal(true);
  /** Why the vault cannot be saved as a profile; `""` when it can. */
  protected readonly loadError = signal("");
  protected readonly error = signal("");
  protected readonly busy = signal(false);
  private readonly reserved = signal<string[]>([]);
  private readonly taken = signal<string[]>([]);
  private readonly values = signal({ id: "", name: "" });

  protected readonly saveForm = form(this.values, (path) => {
    validate(path.id, ({ value }) => profileIdError(value(), this.reserved(), this.taken()));
    validate(path.name, ({ value }) =>
      value().trim() === ""
        ? { kind: "required", message: $localize`:@@vaultProfiles.name.missing:Enter a name.` }
        : undefined,
    );
  });

  ngOnInit(): void {
    void this.load();
  }

  protected async load(): Promise<void> {
    this.loading.set(true);
    try {
      const [contents, profiles, own] = await Promise.all([
        this.service.contents(),
        this.service.list(),
        this.service.own(),
      ]);
      const ids = (source: "builtin" | "own") =>
        profiles.filter((p) => p.source === source).map((p) => p.id);
      this.reserved.set(ids("builtin"));
      this.taken.set([...ids("own"), ...own.faults.flatMap((f) => (f.id === null ? [] : [f.id]))]);
      this.contents.set(contents);
      this.loadError.set("");
    } catch (err) {
      this.contents.set(null);
      this.loadError.set(commandErrorMessage(err));
    } finally {
      this.loading.set(false);
    }
  }

  protected onHidden(): void {
    this.service.closeSave();
  }

  /** Asks before a typed id or name is dropped: Escape, the close button and Cancel. */
  protected readonly confirmDiscard = (): boolean | Promise<boolean> =>
    !this.saveForm().dirty() ||
    this.confirmation.confirmAsync({
      header: $localize`:@@discard.title:Discard changes`,
      message: $localize`:@@saveVaultProfile.discard.message:The profile is not saved yet.`,
      acceptLabel: $localize`:@@discard.ok:Discard`,
      acceptSeverity: "danger",
      rejectLabel: $localize`:@@vaultProfiles.discard.keep:Keep editing`,
    });

  protected async cancel(): Promise<void> {
    if (await this.confirmDiscard()) this.onHidden();
  }

  protected async save(event: Event): Promise<void> {
    event.preventDefault();
    const listed = this.contents();
    if (!listed || this.busy()) return;
    // Marks the fields as touched; an invalid one shows why nothing is saved.
    await submit(this.saveForm, async () => {
      const { id, name } = this.values();
      this.busy.set(true);
      this.error.set("");
      try {
        await this.service.saveVault(id, name.trim(), listed);
        // The list of profiles shows the new one.
        this.service.closeSave();
        this.service.open();
      } catch (err) {
        if (errorDetail(err) === "changed-on-disk") {
          await this.load();
          this.error.set(
            $localize`:@@saveVaultProfile.changed:The vault changed. Check the list and save again.`,
          );
          return undefined;
        }
        const message = commandErrorMessage(err);
        // The core found something of that name that the list does not show.
        if (commandErrorOf(err)?.code === "already-exists") {
          return { kind: "taken", message, fieldTree: this.saveForm.id };
        }
        this.error.set(message);
      } finally {
        this.busy.set(false);
      }
      return undefined;
    });
  }
}
