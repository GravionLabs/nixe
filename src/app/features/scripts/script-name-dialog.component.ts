import { Component, inject, signal } from "@angular/core";
import { HxButton, HxDialog, HxField, HxInput, HxMessage } from "@gravionlabs/helix-ui";

import { NAME_RULE } from "../../core/scripts/scripts-core";
import { ScriptsService } from "../../core/scripts/scripts.service";

/** Asks for the name of a new agent script and creates it. */
@Component({
  selector: "app-script-name-dialog",
  templateUrl: "./script-name-dialog.component.html",
  styleUrl: "./script-inputs-dialog.component.css",
  imports: [HxButton, HxDialog, HxField, HxInput, HxMessage],
})
export class ScriptNameDialogComponent {
  private readonly scripts = inject(ScriptsService);
  protected readonly rule = NAME_RULE.replaceAll("`", "");
  protected readonly name = signal("");
  protected readonly error = signal("");
  protected readonly busy = signal(false);

  protected set(name: string): void {
    this.name.set(name);
    this.error.set("");
  }

  protected cancel(): void {
    this.scripts.nameRequest.set(false);
  }

  protected async submit(event: Event): Promise<void> {
    event.preventDefault();
    if (this.busy()) return;
    this.busy.set(true);
    const error = await this.scripts.create(this.name().trim());
    this.busy.set(false);
    if (error === null) this.cancel();
    else this.error.set(error);
  }
}
