import type { OnDestroy } from "@angular/core";
import { Component, ElementRef, effect, inject, input, viewChild } from "@angular/core";
import { HxButton } from "@gravionlabs/helix-ui";

import { CommandRegistry } from "../../core/commands/command-registry";
import { ShortcutService } from "../../core/commands/shortcut.service";
import type { ShortcutSetting } from "../../core/settings/setting-rows";

/** The keyboard shortcut of a command in its settings row: record, change, remove and reset. */
@Component({
  selector: "app-shortcut-setting",
  templateUrl: "./shortcut-setting.component.html",
  styleUrl: "./shortcut-setting.component.css",
  imports: [HxButton],
})
export class ShortcutSettingComponent implements OnDestroy {
  readonly item = input.required<ShortcutSetting>();

  protected readonly shortcuts = inject(ShortcutService);
  protected readonly commands = inject(CommandRegistry);

  // The button is a Helix component: read its element, not the component instance.
  private readonly recorder = viewChild("recorder", {
    read: ElementRef<HTMLButtonElement>,
  });

  constructor() {
    effect(() => this.recorder()?.nativeElement.focus());
  }

  /** The accessible name of the key button: the command and its shortcut. */
  protected keyLabel(label: string, key: string): string {
    return $localize`:@@settings.shortcut.keyLabel:${label}:label:: ${key || $localize`:@@settings.shortcut.notSet:Not set`}:key:`;
  }

  /** A recording or unsaved shortcut of this row ends with it; those of other rows stay. */
  ngOnDestroy(): void {
    const id = this.item().commandId;
    if (this.shortcuts.recordingId() === id || this.shortcuts.pending()?.id === id) {
      this.shortcuts.cancel();
    }
  }

  /** While recording, the button swallows every key so no command runs. */
  protected onShortcutKey(event: KeyboardEvent): void {
    if (!this.shortcuts.recording()) return;
    event.preventDefault();
    event.stopPropagation();
    this.shortcuts.capture(event);
  }
}
