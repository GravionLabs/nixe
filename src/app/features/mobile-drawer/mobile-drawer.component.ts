import { Component, computed, effect, inject, output, untracked } from "@angular/core";
import { getHxPlatform, getHxPlatformKind } from "@gravionlabs/helix-app";
import { HxButton, HxDrawer, HxTooltip } from "@gravionlabs/helix-ui";

import { isIos } from "../../core/appearance/appearance-core";
import { CommandRegistry } from "../../core/commands/command-registry";
import { commandErrorMessage } from "../../core/i18n/command-error";
import { DocumentService } from "../../core/file/document.service";
import { GitService } from "../../core/git/git.service";
import { MobileDrawerService, swipeAction } from "../../core/shell/mobile-drawer.service";
import type { TouchPoint } from "../../core/shell/mobile-drawer.service";
import { SettingsService } from "../../core/settings/settings.service";
import { WorkspaceService } from "../../core/workspace/workspace.service";
import { NoteSheetService } from "../note-sheet/note-sheet.service";
import { SearchComponent } from "../search/search.component";
import { SidebarComponent } from "../sidebar/sidebar.component";

/**
 * The drawer of the phone layout (#152): it slides in from the left over the note and holds the file tree,
 * the entry to the search and the actions of the former hamburger menu. The backlinks are in the note sheet (#1406).
 * On iOS, which has no status bar, it also holds the sync of the vault and its result.
 */
@Component({
  selector: "app-mobile-drawer",
  imports: [HxButton, HxDrawer, HxTooltip, SidebarComponent, SearchComponent],
  templateUrl: "./mobile-drawer.component.html",
  styleUrl: "./mobile-drawer.component.css",
  host: {
    "(document:touchstart)": "onTouchStart($event)",
    "(document:touchend)": "onTouchEnd($event)",
  },
})
export class MobileDrawerComponent {
  protected readonly commands = inject(CommandRegistry);
  protected readonly drawer = inject(MobileDrawerService);
  protected readonly doc = inject(DocumentService);
  protected readonly settings = inject(SettingsService);
  protected readonly workspace = inject(WorkspaceService);
  protected readonly git = inject(GitService);
  private readonly noteSheet = inject(NoteSheetService);

  readonly failed = output<string>();
  readonly warned = output<string>();

  private touchStart: TouchPoint | null = null;

  /** True on iOS, where the status bar with its Sync button is not rendered. */
  protected readonly syncsHere = getHxPlatformKind(getHxPlatform()) === "mobile";

  /** False on iOS, which has no folder picker. */
  protected readonly picksFolder = !isIos();

  protected readonly inVault = computed(() => this.workspace.vaultRoot() !== null);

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

  constructor() {
    // A note that opens, from the tree, the search, a link or a bookmark, closes the drawer.
    effect(() => {
      this.doc.path();
      untracked(() => this.drawer.close());
    });
  }

  protected onTouchStart(event: TouchEvent): void {
    const t = event.touches[0];
    this.touchStart = t ? { x: t.clientX, y: t.clientY } : null;
  }

  protected onTouchEnd(event: TouchEvent): void {
    const t = event.changedTouches[0];
    const start = this.touchStart;
    this.touchStart = null;
    if (!t || !start) return;
    const action = swipeAction(start, { x: t.clientX, y: t.clientY }, this.drawer.visible());
    // No drawer over the note sheet.
    if (action === "open" && !this.noteSheet.visible()) this.drawer.open();
    else if (action === "close") this.drawer.close();
  }

  protected openFile(): void {
    void this.attempt(() => this.doc.openWithDialog());
  }

  protected openFolder(): void {
    void this.attempt(() => this.workspace.openFolderWithDialog());
  }

  private async attempt(action: () => Promise<unknown>): Promise<void> {
    try {
      await action();
      this.drawer.close();
    } catch (err) {
      this.failed.emit(commandErrorMessage(err));
    }
  }
}
