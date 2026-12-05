import { Component, computed, inject } from "@angular/core";
import { HxButton, HxTooltip } from "@gravionlabs/helix-ui";

import { DocumentService } from "../../core/file/document.service";
import { MobileDrawerService } from "../../core/shell/mobile-drawer.service";
import { SettingsService } from "../../core/settings/settings.service";

/**
 * The bar at the bottom of the window on a phone (#122): the actions used while reading. The hamburger
 * button opens the drawer (#152) with the navigation and the rest (open file, open folder, LaTeX, theme).
 */
@Component({
  selector: "app-mobile-bar",
  imports: [HxButton, HxTooltip],
  templateUrl: "./mobile-bar.component.html",
  styleUrl: "./mobile-bar.component.css",
})
export class MobileBarComponent {
  protected readonly doc = inject(DocumentService);
  protected readonly settings = inject(SettingsService);
  protected readonly drawer = inject(MobileDrawerService);

  /** The accessible name of the zoom-level button keeps its visible level ("150%"). */
  protected readonly resetZoomLabel = computed(
    () => $localize`:@@mobile.zoom.reset:Reset zoom (${this.settings.zoom()}:INTERPOLATION:%)`,
  );
}
