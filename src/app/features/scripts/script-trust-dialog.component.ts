import { Component, computed, inject, signal } from "@angular/core";
import { HxButton, HxDialog, HxField, HxMessage, HxSwitch } from "@gravionlabs/helix-ui";

import { ScriptsService } from "../../core/scripts/scripts.service";

/**
 * The trust dialog of a new or changed script (ADR 0011 "Trust"): what the read whose hash is
 * trusted holds, a toggle per tool that needs a grant, and what a run may do.
 */
@Component({
  selector: "app-script-trust-dialog",
  templateUrl: "./script-trust-dialog.component.html",
  styleUrl: "./script-trust-dialog.component.css",
  imports: [HxButton, HxDialog, HxField, HxMessage, HxSwitch],
})
export class ScriptTrustDialogComponent {
  private readonly scripts = inject(ScriptsService);
  protected readonly request = this.scripts.trustRequest()!;
  protected readonly script = this.request.script;
  protected readonly header = $localize`:@@scripts.trust.header:Trust the script ${this.script.name}:name:?`;
  /** A folder trigger: the dialog states it, and only then it is trusted. */
  protected readonly triggers = this.script.watch.length > 0;

  /** The grants the script has already; off for a new or changed one. */
  private readonly granted = signal<ReadonlySet<string>>(new Set(this.script.grants));
  protected readonly grants = computed(() =>
    this.script.grantTools.map((tool) => ({ tool, on: this.granted().has(tool) })),
  );

  protected toggle(tool: string, on: boolean): void {
    this.granted.update((set) => {
      const next = new Set(set);
      if (on) next.add(tool);
      else next.delete(tool);
      return next;
    });
  }

  protected cancel(): void {
    this.request.answer(null);
  }

  protected trust(): void {
    this.request.answer({
      grants: this.script.grantTools.filter((t) => this.granted().has(t)),
      trigger: this.triggers,
    });
  }
}
