import { Component, type ElementRef, Input, ViewChild } from "@angular/core";
import { HxDialog } from "@gravionlabs/helix-ui";

import type { PluginModalEntry } from "../../core/plugins/plugin-modals";

/** The dialog of a plugin: its elements as it made them. Escape and the close button close it. */
@Component({
  selector: "app-plugin-modal",
  templateUrl: "./plugin-modal.component.html",
  imports: [HxDialog],
})
export class PluginModalComponent {
  // Decorators, not a signal input and query: the JIT-compiled specs support only these.
  @Input({ required: true }) modal!: PluginModalEntry;

  protected readonly closeLabel = $localize`:@@plugins.modal.close:Close`;
  private readonly fallbackLabel = $localize`:@@plugins.modal.label:Dialog of a plugin`;

  @ViewChild("body") set body(body: ElementRef<HTMLElement> | undefined) {
    body?.nativeElement.replaceChildren(this.modal.containerEl);
  }

  /** The title the plugin wrote: the dialog has no header of its own. */
  protected label(): string {
    // `titleEl` is the first child of the container of a modal.
    return this.modal.containerEl.firstElementChild?.textContent?.trim() || this.fallbackLabel;
  }
}
