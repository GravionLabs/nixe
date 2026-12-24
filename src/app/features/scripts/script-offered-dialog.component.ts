import { Component, computed, inject, signal } from "@angular/core";
import { HxButton, HxCheckbox, HxDialog, HxField, HxMessage } from "@gravionlabs/helix-ui";

import type { OfferedFile } from "../../core/file/backend";
import { scriptReasonText } from "../../core/scripts/script-reason";
import { ScriptTriggersService, offeredKey } from "../../core/scripts/script-triggers.service";

/** The files that wait for a folder trigger: the user runs the chosen ones or dismisses them. */
@Component({
  selector: "app-script-offered-dialog",
  templateUrl: "./script-offered-dialog.component.html",
  styleUrl: "./script-offered-dialog.component.css",
  imports: [HxButton, HxCheckbox, HxDialog, HxField, HxMessage],
})
export class ScriptOfferedDialogComponent {
  protected readonly triggers = inject(ScriptTriggersService);

  private readonly chosen = signal<ReadonlySet<string>>(new Set());
  protected readonly rows = computed(() =>
    this.triggers.offered().map((offered) => {
      const key = offeredKey(offered);
      return {
        key,
        offered,
        why: scriptReasonText(offered.reason),
        script: this.triggers.nameOf(offered.script),
        on: this.chosen().has(key),
      };
    }),
  );
  protected readonly selected = computed<OfferedFile[]>(() =>
    this.rows()
      .filter((r) => r.on)
      .map((r) => r.offered),
  );

  protected toggle(key: string, on: boolean): void {
    this.chosen.update((set) => {
      const next = new Set(set);
      if (on) next.add(key);
      else next.delete(key);
      return next;
    });
  }

  protected run(): void {
    const files = this.selected();
    this.chosen.set(new Set());
    void this.triggers.run(files);
  }

  protected dismiss(): void {
    const files = this.selected();
    this.chosen.set(new Set());
    this.triggers.dismiss(files);
  }
}
