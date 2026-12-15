import { Component, computed, effect, inject, signal, untracked } from "@angular/core";
import { HxButton, HxMessage } from "@gravionlabs/helix-ui";
import { convertFileSrc } from "@tauri-apps/api/core";

import { backend } from "../../core/file/backend";
import { basename } from "../../core/markdown/paths";
import { CURRENT_TAB, TabsService } from "../../core/tabs/tabs.service";

/** The image tab: an image file of the vault over the width of the pane, scaled down to fit. */
@Component({
  selector: "app-image-view",
  imports: [HxButton, HxMessage],
  templateUrl: "./image-view.component.html",
  styleUrl: "./image-view.component.css",
})
export class ImageViewComponent {
  private readonly tab = inject(CURRENT_TAB);
  private readonly tabs = inject(TabsService);

  protected readonly name = computed(() => basename(this.tab.image() ?? ""));
  protected readonly src = computed(() => convertFileSrc(this.tab.image() ?? ""));
  /** `missing`: the file is gone; `broken`: it is there and the webview cannot show it. */
  protected readonly state = signal<"ok" | "missing" | "broken">("ok");

  constructor() {
    effect(() => {
      const path = this.tab.image();
      untracked(() => {
        this.state.set("ok");
        if (path !== null) void this.check(path, "ok");
      });
    });
  }

  protected failed(): void {
    const path = this.tab.image();
    if (path !== null) void this.check(path, "broken");
  }

  protected close(): void {
    const pane = this.tabs.panes().find((p) => p.tabs.includes(this.tab));
    if (pane) this.tabs.closeTab(pane.id, this.tab.id);
  }

  /** Sets `missing` for a file that is gone, else `present`, unless the tab shows another by now. */
  private async check(path: string, present: "ok" | "broken"): Promise<void> {
    const there = await backend.isFile(path).catch(() => false);
    if (this.tab.image() !== path) return;
    if (!there) this.state.set("missing");
    else if (present === "broken") this.state.set("broken");
  }
}
