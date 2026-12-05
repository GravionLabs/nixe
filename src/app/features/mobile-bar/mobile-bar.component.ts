import { Component, computed, inject, output } from "@angular/core";
import { HxButton, HxMenu, HxTooltip, type HxMenuItem } from "@gravionlabs/helix-ui";

import { commandErrorMessage } from "../../core/i18n/command-error";
import { DocumentService } from "../../core/file/document.service";
import { SettingsService } from "../../core/settings/settings.service";
import { WorkspaceService } from "../../core/workspace/workspace.service";

/**
 * The bar at the bottom of the window on a phone (#122): the actions used while reading. The hamburger
 * button opens a menu with the rest (open file, open folder, LaTeX, theme).
 */
@Component({
  selector: "app-mobile-bar",
  imports: [HxButton, HxMenu, HxTooltip],
  templateUrl: "./mobile-bar.component.html",
  styleUrl: "./mobile-bar.component.css",
})
export class MobileBarComponent {
  protected readonly doc = inject(DocumentService);
  protected readonly settings = inject(SettingsService);
  private readonly workspace = inject(WorkspaceService);

  readonly failed = output<string>();

  protected readonly themeLabel = computed(() => {
    switch (this.settings.themeMode()) {
      case "light":
        return $localize`:@@mobile.theme.light:Theme: light`;
      case "dark":
        return $localize`:@@mobile.theme.dark:Theme: dark`;
      default:
        return $localize`:@@mobile.theme.system:Theme: system`;
    }
  });

  protected readonly mathLabel = computed(() =>
    this.settings.math()
      ? $localize`:@@mobile.menu.latexOn:LaTeX: on`
      : $localize`:@@mobile.menu.latexOff:LaTeX: off`,
  );

  /** The accessible name of the zoom-level button keeps its visible level ("150%"). */
  protected readonly resetZoomLabel = computed(
    () => $localize`:@@mobile.zoom.reset:Reset zoom (${this.settings.zoom()}:INTERPOLATION:%)`,
  );

  /** The entries of the hamburger menu; Helix closes the menu after an entry and on a tap outside. */
  protected readonly items = computed<HxMenuItem[]>(() => [
    {
      label: $localize`:@@mobile.menu.openFile:Open file`,
      command: () => void this.attempt(() => this.doc.openWithDialog()),
    },
    {
      label: $localize`:@@mobile.menu.openFolder:Open folder`,
      command: () => void this.attempt(() => this.workspace.openFolderWithDialog()),
    },
    { label: this.mathLabel(), command: () => this.settings.math.update((v) => !v) },
    { label: this.themeLabel(), command: () => this.settings.cycleTheme() },
  ]);

  private async attempt(action: () => Promise<unknown>): Promise<void> {
    try {
      await action();
    } catch (err) {
      this.failed.emit(commandErrorMessage(err));
    }
  }
}
