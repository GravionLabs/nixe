import { Component, inject, signal } from "@angular/core";
import { HxButton, HxDialog, HxField, HxFieldset, HxInput, HxRadio } from "@gravionlabs/helix-ui";

import { NAME_RULE, type ScriptTemplate } from "../../core/scripts/scripts-core";
import { ScriptsService } from "../../core/scripts/scripts.service";
import { MIND_MAP_NAME } from "../../core/scripts/templates/mind-map";

/** Asks for the name of a new agent script and creates it. */
@Component({
  selector: "app-script-name-dialog",
  templateUrl: "./script-name-dialog.component.html",
  styleUrl: "./script-name-dialog.component.css",
  imports: [HxButton, HxDialog, HxField, HxFieldset, HxInput, HxRadio],
})
export class ScriptNameDialogComponent {
  private readonly scripts = inject(ScriptsService);
  protected readonly rule = NAME_RULE.replaceAll("`", "");
  protected readonly templates: { label: string; value: ScriptTemplate }[] = [
    {
      label: $localize`:A new agent script without a task@@scripts.new.template.empty:Empty`,
      value: "empty",
    },
    {
      label: $localize`:Template of a new agent script@@scripts.new.template.mindMap:Mind map of a topic`,
      value: "mind-map",
    },
  ];
  protected readonly template = signal<ScriptTemplate>("empty");
  protected readonly name = signal("");
  protected readonly error = signal("");
  protected readonly busy = signal(false);

  protected set(name: string): void {
    this.name.set(name);
    this.error.set("");
  }

  protected choose(template: ScriptTemplate): void {
    this.template.set(template);
    if (template === "mind-map") this.set(MIND_MAP_NAME);
  }

  protected cancel(): void {
    this.scripts.nameRequest.set(false);
  }

  protected async submit(event: Event): Promise<void> {
    event.preventDefault();
    if (this.busy()) return;
    this.busy.set(true);
    const error = await this.scripts.create(this.name().trim(), this.template());
    this.busy.set(false);
    if (error === null) this.cancel();
    else this.error.set(error);
  }
}
