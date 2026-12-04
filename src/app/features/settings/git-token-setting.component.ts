import { Component, input, signal } from "@angular/core";
import { HxButton, HxInput } from "@gravionlabs/helix-ui";

import { commandErrorMessage } from "../../core/i18n/command-error";
import type { GitTokenSetting } from "../../core/settings/setting-rows";

/** The GitHub access token in its settings row: save, replace, delete and GitHub CLI sign-in. */
@Component({
  selector: "app-git-token-setting",
  templateUrl: "./git-token-setting.component.html",
  styleUrl: "./git-token-setting.component.css",
  imports: [HxButton, HxInput],
})
export class GitTokenSettingComponent {
  readonly item = input.required<GitTokenSetting>();

  protected readonly tokenError = signal("");
  /** The token field is hidden until the user picks Replace or the manual fallback. */
  protected readonly tokenEditing = signal(false);

  protected showTokenInput(): boolean {
    const item = this.item();
    return (
      this.tokenEditing() || item.prompt() !== null || (!item.stored() && !item.gh?.available())
    );
  }

  protected async saveToken(input: HTMLInputElement): Promise<void> {
    try {
      await this.item().save(input.value);
      input.value = "";
      this.tokenError.set("");
      this.tokenEditing.set(false);
    } catch (err) {
      this.tokenError.set(commandErrorMessage(err));
    }
  }

  protected async deleteToken(): Promise<void> {
    try {
      await this.item().remove();
      this.tokenError.set("");
    } catch (err) {
      this.tokenError.set(commandErrorMessage(err));
    }
  }
}
