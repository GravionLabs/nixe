import { Component, computed, effect, inject, output, untracked } from "@angular/core";
import { HxButton, HxDrawer, HxFileUpload, HxTooltip } from "@gravionlabs/helix-ui";

import { isIos } from "../../core/appearance/appearance-core";
import { collectAttached, photoName } from "../../core/editor/attachment-core";
import { backend } from "../../core/file/backend";
import type { Attached } from "../../core/file/backend";
import { commandErrorMessage } from "../../core/i18n/command-error";
import { pluralForm } from "../../core/i18n/ui-locale";
import { DocumentService } from "../../core/file/document.service";
import { MobileDrawerService, swipeAction } from "../../core/shell/mobile-drawer.service";
import type { TouchPoint } from "../../core/shell/mobile-drawer.service";
import { SettingsService } from "../../core/settings/settings.service";
import { WorkspaceService } from "../../core/workspace/workspace.service";
import { BacklinksComponent } from "../backlinks/backlinks.component";
import { SearchComponent } from "../search/search.component";
import { SidebarComponent } from "../sidebar/sidebar.component";

/**
 * The drawer of the phone layout (#152): it slides in from the left over the note and holds the file tree,
 * the entry to the search, the backlinks of the open note and the actions of the former hamburger menu.
 */
@Component({
  selector: "app-mobile-drawer",
  imports: [
    HxButton,
    HxDrawer,
    HxFileUpload,
    HxTooltip,
    SidebarComponent,
    SearchComponent,
    BacklinksComponent,
  ],
  templateUrl: "./mobile-drawer.component.html",
  styleUrl: "./mobile-drawer.component.css",
  host: {
    "(document:touchstart)": "onTouchStart($event)",
    "(document:touchend)": "onTouchEnd($event)",
  },
})
export class MobileDrawerComponent {
  protected readonly drawer = inject(MobileDrawerService);
  protected readonly doc = inject(DocumentService);
  protected readonly settings = inject(SettingsService);
  protected readonly workspace = inject(WorkspaceService);

  readonly failed = output<string>();
  readonly warned = output<string>();

  private touchStart: TouchPoint | null = null;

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
    if (action === "open") this.drawer.open();
    else if (action === "close") this.drawer.close();
  }

  protected openFile(): void {
    void this.attempt(() => this.doc.openWithDialog());
  }

  protected openFolder(): void {
    void this.attempt(() => this.workspace.openFolderWithDialog());
  }

  /** Opens the system picker; on iOS it offers the camera and the photo library (#1396). */
  protected pickPhotos(picker: HTMLElement): void {
    picker.querySelector<HTMLInputElement>("input[type=file]")?.click();
  }

  /** Writes the picked photos into the inbox one by one and says how many arrived. */
  protected async savePhotos(files: File[]): Promise<void> {
    this.drawer.close();
    const saved: Attached[] = [];
    try {
      for (const file of files) {
        const bytes = Array.from(new Uint8Array(await file.arrayBuffer()));
        saved.push(await backend.saveToInbox(photoName(new Date()), bytes));
      }
    } catch (err) {
      this.failed.emit(
        $localize`:@@mobile.photo.failed:Saving the photo failed: ${commandErrorMessage(err)}:reason:`,
      );
    }
    if (saved.length === 0) return;
    for (const warning of collectAttached(saved).warnings) this.failed.emit(warning);
    const count = saved.length;
    this.warned.emit(
      pluralForm(count) === "one"
        ? $localize`:@@mobile.photo.saved.one:${count}:count: photo saved to the inbox`
        : $localize`:@@mobile.photo.saved.other:${count}:count: photos saved to the inbox`,
    );
    await this.workspace.reloadTree().catch(() => undefined);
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
