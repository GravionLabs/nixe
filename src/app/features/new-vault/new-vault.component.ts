import { Component, computed, inject } from "@angular/core";
import {
  HxButton,
  HxCheckbox,
  HxDialog,
  HxField,
  HxFieldset,
  HxInput,
  HxInputGroup,
  HxMessage,
  HxSelect,
} from "@gravionlabs/helix-ui";

import { commandErrorMessage } from "../../core/i18n/command-error";
import { uiLocale } from "../../core/i18n/ui-locale";
import {
  VaultProfilesService,
  profileDescription,
  profileName,
} from "../../core/workspace/vault-profiles.service";
import { NewVaultService } from "../../core/workspace/new-vault.service";

/** The name of a language in the UI language, for example "Deutsch" or "German". */
function languageLabel(code: string): string {
  return new Intl.DisplayNames([uiLocale()], { type: "language" }).of(code) ?? code;
}

/** Dialog of `File → New vault…`: folder, profiles, language, the preview and the creation. */
@Component({
  selector: "app-new-vault",
  templateUrl: "./new-vault.component.html",
  styleUrl: "./new-vault.component.css",
  imports: [
    HxButton,
    HxCheckbox,
    HxDialog,
    HxField,
    HxFieldset,
    HxInput,
    HxInputGroup,
    HxMessage,
    HxSelect,
  ],
})
export class NewVaultComponent {
  protected readonly vault = inject(NewVaultService);
  protected readonly vaultProfiles = inject(VaultProfilesService);

  protected readonly rows = computed(() => {
    const lang = uiLocale().split("-")[0];
    return this.vault.profiles().map((info) => ({
      id: info.id,
      name: info.repository
        ? `${profileName(info, lang)} (${info.repository})`
        : profileName(info, lang),
      description: profileDescription(info, lang),
      on: this.vault.selected().includes(info.id),
    }));
  });

  protected readonly languageOptions = computed(() =>
    [...new Set([...this.vault.languages(), "en"])].map((value) => ({
      value,
      label: languageLabel(value),
    })),
  );

  protected onHidden(): void {
    if (this.vault.visible()) this.vault.close();
  }

  protected submit(event: Event): void {
    event.preventDefault();
    void this.vault.create();
  }

  protected async chooseFolder(): Promise<void> {
    try {
      await this.vault.chooseFolder();
    } catch (err) {
      this.vault.error.set(commandErrorMessage(err));
    }
  }
}
