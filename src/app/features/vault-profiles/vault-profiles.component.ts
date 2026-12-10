import { Component, type OnInit, computed, inject, signal, viewChild } from "@angular/core";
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

import { detectPlatform } from "../../core/appearance/appearance-core";
import type { OwnProfiles, ProfileInfo } from "../../core/file/backend";
import { commandErrorMessage, commandErrorOf } from "../../core/i18n/command-error";
import { uiLocale } from "../../core/i18n/ui-locale";
import { TabsService } from "../../core/tabs/tabs.service";
import { NewVaultService } from "../../core/workspace/new-vault.service";
import { VaultProfileEditService } from "../../core/workspace/vault-profile-edit.service";
import {
  VaultProfilesService,
  profileIdError,
  profileName,
} from "../../core/workspace/vault-profiles.service";
import { ProfileRepositoriesComponent } from "./profile-repositories.component";

/** One profile of the list; `fault`: an own one that is left out, with why. */
interface Row {
  key: string;
  /** The name of the folder; null: the folder of the own profiles itself is the fault. */
  id: string | null;
  name: string;
  own: boolean;
  /** The Git repository of a fetched profile, else null. */
  repository: string | null;
  /** The skills a fetched profile names that are not offered. */
  droppedSkills: string;
  fault: string | null;
}

/**
 * Dialog of `Vault profiles…` (#1242): the profiles with their source and the faults of the own
 * ones, the copy of a built-in one, and for an own one its manifest (#1243), its folder and its
 * removal. Below them the Git repositories with profiles (#1246). On iOS it only lists the profiles.
 */
@Component({
  selector: "app-vault-profiles",
  templateUrl: "./vault-profiles.component.html",
  styleUrl: "./vault-profiles.component.css",
  imports: [
    FormField,
    HxButton,
    HxDialog,
    HxField,
    HxForm,
    HxInput,
    HxMessage,
    HxSkeleton,
    ProfileRepositoriesComponent,
  ],
})
export class VaultProfilesComponent implements OnInit {
  protected readonly service = inject(VaultProfilesService);
  private readonly confirmation = inject(HxConfirmationService);
  private readonly tabs = inject(TabsService);
  private readonly newVault = inject(NewVaultService);
  private readonly edits = inject(VaultProfileEditService);

  private readonly repositories = viewChild(ProfileRepositoriesComponent);

  protected readonly canManage = detectPlatform(navigator.userAgent) !== "ios";
  private readonly profiles = signal<ProfileInfo[]>([]);
  private readonly own = signal<OwnProfiles>({ folder: null, faults: [] });
  protected readonly error = signal("");
  protected readonly loading = signal(true);
  /** Why the profiles could not be listed; `""` when they could. */
  protected readonly loadError = signal("");

  /** The built-in profile that is being copied; null shows the list. */
  protected readonly source = signal<Row | null>(null);
  private readonly values = signal({ id: "", name: "" });
  /** Whether a copy or a delete or the file manager is under way. */
  protected readonly busy = signal(false);

  protected readonly rows = computed<Row[]>(() => {
    const language = uiLocale().split("-")[0];
    const listed = this.profiles().map((info) => ({
      key: `${info.source}:${info.id}`,
      id: info.id,
      name: profileName(info, language),
      own: info.source === "own",
      repository: info.repository ?? null,
      droppedSkills: (info.droppedSkills ?? []).join(", "),
      fault: null,
    }));
    const faulty = this.own().faults.map((fault) => ({
      key: `fault:${fault.id ?? ""}`,
      id: fault.id,
      name: fault.id ?? this.own().folder ?? "",
      own: true,
      repository: null,
      droppedSkills: "",
      fault: fault.reason,
    }));
    return [...listed, ...faulty];
  });

  protected readonly copyForm = form(this.values, (path) => {
    validate(path.id, ({ value }) => {
      const ids = (own: boolean) =>
        this.rows().flatMap((row) => (row.own === own && row.id !== null ? [row.id] : []));
      return profileIdError(value(), ids(false), ids(true));
    });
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
      const [profiles, own] = await Promise.all([this.service.list(), this.service.own()]);
      this.profiles.set(profiles);
      this.own.set(own);
      this.loadError.set("");
    } catch (err) {
      this.loadError.set(commandErrorMessage(err));
    } finally {
      this.loading.set(false);
    }
  }

  protected onHidden(): void {
    this.service.close();
  }

  protected startCopy(row: Row): void {
    this.copyForm().reset({ id: "", name: "" });
    this.error.set("");
    this.source.set(row);
  }

  /** Asks before the dialog drops a typed copy or repository URL: Escape and the close buttons. */
  protected readonly confirmDiscard = (): boolean | Promise<boolean> => {
    if (this.isCopyTyped()) return this.askDiscardCopy();
    return (
      !this.repositories()?.hasDraft() ||
      this.askDiscard(
        $localize`:@@vaultProfiles.repositories.discard.message:The repository is not added yet.`,
      )
    );
  };

  private isCopyTyped(): boolean {
    return this.source() !== null && this.copyForm().dirty();
  }

  private askDiscardCopy(): Promise<boolean> {
    return this.askDiscard(
      $localize`:@@vaultProfiles.discard.message:The profile is not copied yet.`,
    );
  }

  private askDiscard(message: string): Promise<boolean> {
    return this.confirmation.confirmAsync({
      header: $localize`:@@discard.title:Discard changes`,
      message,
      acceptLabel: $localize`:@@discard.ok:Discard`,
      acceptSeverity: "danger",
      rejectLabel: $localize`:@@vaultProfiles.discard.keep:Keep editing`,
    });
  }

  protected async closeDialog(): Promise<void> {
    if (await this.confirmDiscard()) this.onHidden();
  }

  protected async cancelCopy(): Promise<void> {
    if (this.isCopyTyped() && !(await this.askDiscardCopy())) return;
    this.source.set(null);
    this.error.set("");
  }

  protected async copy(event: Event): Promise<void> {
    event.preventDefault();
    const from = this.source()?.id;
    if (!from || this.busy()) return;
    // Marks the fields as touched; an invalid one shows why nothing is copied.
    await submit(this.copyForm, async () => {
      const { id, name } = this.values();
      this.busy.set(true);
      this.error.set("");
      try {
        await this.service.copy(from, id, name.trim());
        await this.load();
        this.source.set(null);
      } catch (err) {
        const message = commandErrorMessage(err);
        // The core found something of that name that the list does not show.
        if (commandErrorOf(err)?.code === "already-exists") {
          return { kind: "taken", message, fieldTree: this.copyForm.id };
        }
        this.error.set(message);
      } finally {
        this.busy.set(false);
      }
      return undefined;
    });
  }

  /** Opens the manifest in a tab; the dialogs would lie over it. */
  protected async editManifest(row: Row): Promise<void> {
    if (row.id === null || !(await this.confirmDiscard())) return;
    this.error.set("");
    try {
      this.tabs.openProfile(row.id);
    } catch (err) {
      this.error.set(commandErrorMessage(err));
      return;
    }
    this.newVault.close();
    this.service.close();
  }

  protected async reveal(row: Row): Promise<void> {
    const folder = this.own().folder;
    if (folder === null || row.id === null || this.busy()) return;
    this.busy.set(true);
    this.error.set("");
    try {
      await this.service.reveal(folder, row.id);
    } catch (err) {
      this.error.set(commandErrorMessage(err));
    } finally {
      this.busy.set(false);
    }
  }

  protected async remove(row: Row): Promise<void> {
    if (row.id === null || this.busy()) return;
    const confirmed = await this.confirmation.confirmAsync({
      header: $localize`:@@vaultProfiles.delete.header:Delete profile`,
      message: $localize`:@@vaultProfiles.delete.message:Move the profile “${row.name}:name:” to the trash? Vaults made from it stay as they are.`,
      acceptLabel: $localize`:@@vaultProfiles.delete.accept:Delete`,
      acceptSeverity: "danger",
      rejectLabel: $localize`:@@common.cancel:Cancel`,
    });
    if (!confirmed) return;
    this.busy.set(true);
    this.error.set("");
    try {
      await this.service.remove(row.id);
      this.tabs.closeProfile(row.id);
      this.edits.forget(row.id);
    } catch (err) {
      this.error.set(commandErrorMessage(err));
    }
    await this.load();
    this.busy.set(false);
  }
}
