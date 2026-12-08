import { Component, type OnInit, computed, inject, signal } from "@angular/core";
import {
  HxButton,
  HxConfirmationService,
  HxDialog,
  HxField,
  HxInput,
  HxMessage,
} from "@gravionlabs/helix-ui";

import { detectPlatform } from "../../core/appearance/appearance-core";
import type { OwnProfiles, ProfileInfo } from "../../core/file/backend";
import { commandErrorMessage } from "../../core/i18n/command-error";
import { uiLocale } from "../../core/i18n/ui-locale";
import {
  type ProfileIdProblem,
  VaultProfilesService,
  profileIdProblem,
  profileName,
} from "../../core/workspace/vault-profiles.service";

/** One profile of the list; `fault`: an own one that is left out, with why. */
interface Row {
  key: string;
  /** The name of the folder; null: the folder of the own profiles itself is the fault. */
  id: string | null;
  name: string;
  own: boolean;
  fault: string | null;
}

const PROBLEMS: Record<ProfileIdProblem, string> = {
  invalid: $localize`:@@vaultProfiles.id.invalid:Use lowercase letters a–z, digits and hyphens, starting with a letter.`,
  reserved: $localize`:@@vaultProfiles.id.reserved:A built-in profile has this id.`,
  taken: $localize`:@@vaultProfiles.id.taken:An own profile has this id already.`,
};

/**
 * Dialog of `Vault profiles…` (#1242): the profiles with their source and the faults of the own
 * ones, the copy of a built-in one, and for an own one its folder and its removal. On iOS it only
 * lists them.
 */
@Component({
  selector: "app-vault-profiles",
  templateUrl: "./vault-profiles.component.html",
  styleUrl: "./vault-profiles.component.css",
  imports: [HxButton, HxDialog, HxField, HxInput, HxMessage],
})
export class VaultProfilesComponent implements OnInit {
  protected readonly service = inject(VaultProfilesService);
  private readonly confirmation = inject(HxConfirmationService);

  protected readonly canManage = detectPlatform(navigator.userAgent) !== "ios";
  private readonly profiles = signal<ProfileInfo[]>([]);
  private readonly own = signal<OwnProfiles>({ folder: null, faults: [] });
  protected readonly error = signal("");

  /** The built-in profile that is being copied; null shows the list. */
  protected readonly source = signal<Row | null>(null);
  protected readonly id = signal("");
  protected readonly name = signal("");
  protected readonly submitted = signal(false);
  protected readonly busy = signal(false);

  protected readonly rows = computed<Row[]>(() => {
    const language = uiLocale().split("-")[0];
    const listed = this.profiles().map((info) => ({
      key: `${info.source}:${info.id}`,
      id: info.id,
      name: profileName(info, language),
      own: info.source === "own",
      fault: null,
    }));
    const faulty = this.own().faults.map((fault) => ({
      key: `fault:${fault.id ?? ""}`,
      id: fault.id,
      name: fault.id ?? this.own().folder ?? "",
      own: true,
      fault: fault.reason,
    }));
    return [...listed, ...faulty];
  });

  private readonly idProblem = computed(() => {
    const ids = (own: boolean) =>
      this.rows().flatMap((row) => (row.own === own && row.id !== null ? [row.id] : []));
    return profileIdProblem(this.id(), ids(false), ids(true));
  });

  /** The message at the id field, once something was typed or the form was sent. */
  protected readonly idError = computed(() => {
    const problem = this.idProblem();
    return problem !== null && (this.submitted() || this.id() !== "") ? PROBLEMS[problem] : null;
  });

  protected readonly nameError = computed(() =>
    this.submitted() && this.name().trim() === ""
      ? $localize`:@@vaultProfiles.name.missing:Enter a name.`
      : null,
  );

  ngOnInit(): void {
    void this.load();
  }

  private async load(): Promise<void> {
    try {
      const [profiles, own] = await Promise.all([this.service.list(), this.service.own()]);
      this.profiles.set(profiles);
      this.own.set(own);
    } catch (err) {
      this.error.set(commandErrorMessage(err));
    }
  }

  protected onHidden(): void {
    this.service.close();
  }

  protected startCopy(row: Row): void {
    this.id.set("");
    this.name.set("");
    this.submitted.set(false);
    this.error.set("");
    this.source.set(row);
  }

  protected back(): void {
    this.source.set(null);
    this.error.set("");
  }

  protected async copy(event: Event): Promise<void> {
    event.preventDefault();
    this.submitted.set(true);
    const from = this.source()?.id;
    if (!from || this.busy() || this.idProblem() !== null || this.name().trim() === "") return;
    this.busy.set(true);
    this.error.set("");
    try {
      await this.service.copy(from, this.id(), this.name().trim());
      await this.load();
      this.source.set(null);
    } catch (err) {
      this.error.set(commandErrorMessage(err));
    } finally {
      this.busy.set(false);
    }
  }

  protected async reveal(row: Row): Promise<void> {
    const folder = this.own().folder;
    if (folder === null || row.id === null) return;
    this.error.set("");
    try {
      await this.service.reveal(folder, row.id);
    } catch (err) {
      this.error.set(commandErrorMessage(err));
    }
  }

  protected async remove(row: Row): Promise<void> {
    if (row.id === null) return;
    const confirmed = await this.confirmation.confirmAsync({
      header: $localize`:@@vaultProfiles.delete.header:Delete profile`,
      message: $localize`:@@vaultProfiles.delete.message:Move the profile “${row.name}:name:” to the trash? Vaults made from it stay as they are.`,
      acceptLabel: $localize`:@@vaultProfiles.delete.accept:Delete`,
      acceptSeverity: "danger",
      rejectLabel: $localize`:@@common.cancel:Cancel`,
    });
    if (!confirmed) return;
    this.error.set("");
    try {
      await this.service.remove(row.id);
    } catch (err) {
      this.error.set(commandErrorMessage(err));
    }
    await this.load();
  }
}
