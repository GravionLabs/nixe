import { Component, computed, input, signal } from "@angular/core";
import { HxButton } from "@gravionlabs/helix-ui";

import type { UnmappedSetting } from "../../core/settings/setting-rows";

/** More names than this are folded into a `details` element. */
const SHOWN = 5;

/**
 * The note below the switch of a plugin (#1985): the parts of Obsidian's API it used that Nixe does
 * not offer, and a button that copies their names.
 */
@Component({
  selector: "app-unmapped-setting",
  templateUrl: "./unmapped-setting.component.html",
  styleUrl: "./unmapped-setting.component.css",
  imports: [HxButton],
})
export class UnmappedSettingComponent {
  readonly item = input.required<UnmappedSetting>();

  protected readonly many = computed(() => this.item().names.length > SHOWN);
  private readonly text = computed(() => this.item().names.join("\n"));
  /** What the last copy put on the clipboard; null after a failed one. */
  private readonly written = signal<string | null>(null);
  /** False again once the list has a name the clipboard does not. */
  protected readonly copied = computed(() => this.written() === this.text());
  protected readonly failed = signal(false);

  protected async copy(): Promise<void> {
    const text = this.text();
    this.failed.set(false);
    try {
      await navigator.clipboard.writeText(text);
      this.written.set(text);
    } catch {
      this.written.set(null);
      this.failed.set(true);
    }
  }
}
