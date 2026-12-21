import { Component, inject, signal } from "@angular/core";
import { HxButton, HxDialog, HxField, HxInput, HxMessage } from "@gravionlabs/helix-ui";

import { ScriptsService } from "../../core/scripts/scripts.service";

/** Asks for the declared inputs of a script before it starts, with the defaults filled in. */
@Component({
  selector: "app-script-inputs-dialog",
  templateUrl: "./script-inputs-dialog.component.html",
  styleUrl: "./script-inputs-dialog.component.css",
  imports: [HxButton, HxDialog, HxField, HxInput, HxMessage],
})
export class ScriptInputsDialogComponent {
  private readonly scripts = inject(ScriptsService);
  protected readonly request = this.scripts.inputsRequest()!;
  protected readonly script = this.request.script;
  protected readonly header = $localize`:@@scripts.inputs.header:Run ${this.script.name}:name:`;
  protected readonly values = signal<Record<string, string>>(
    Object.fromEntries(this.script.inputs.map((i) => [i.name, i.default ?? ""])),
  );
  protected readonly error = signal("");

  protected set(name: string, value: string): void {
    this.values.update((values) => ({ ...values, [name]: value }));
  }

  protected cancel(): void {
    this.request.answer(null);
  }

  protected submit(event: Event): void {
    event.preventDefault();
    const missing = this.script.inputs.filter((i) => i.required && !this.values()[i.name]?.trim());
    if (missing.length) {
      const names = missing.map((i) => i.name).join(", ");
      this.error.set($localize`:@@scripts.inputs.missing:Fill in: ${names}:names:`);
      return;
    }
    this.request.answer(this.values());
  }
}
