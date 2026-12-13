import { Component, computed, effect, inject, output, signal, untracked } from "@angular/core";
import { HxButton, HxList, HxListRow, HxSelectButton } from "@gravionlabs/helix-ui";

import { isIos } from "../../core/appearance/appearance-core";
import { CommandRegistry } from "../../core/commands/command-registry";
import { backend } from "../../core/file/backend";
import { DocumentService } from "../../core/file/document.service";
import { GitService } from "../../core/git/git.service";
import { commandErrorMessage } from "../../core/i18n/command-error";
import { basename, joinPath } from "../../core/markdown/paths";
import { MobileDrawerService, swipeAction } from "../../core/shell/mobile-drawer.service";
import type { DrawerSection, TouchPoint } from "../../core/shell/mobile-drawer.service";
import { SettingsService } from "../../core/settings/settings.service";
import { fileLabel } from "../../core/switcher/fuzzy";
import { SwitcherService } from "../../core/switcher/switcher.service";
import { missingMessage } from "../../core/workspace/recent-picker.service";
import { WorkspaceService } from "../../core/workspace/workspace.service";
import { BookmarksComponent } from "../bookmarks/bookmarks.component";
import { NoteSheetService } from "../note-sheet/note-sheet.service";
import { SearchComponent } from "../search/search.component";
import { SyncSheetService } from "../sync-indicator/sync-sheet.service";
import { SidebarComponent } from "../sidebar/sidebar.component";

/** How many recently opened notes the Files section lists above the tree. */
export const DRAWER_RECENT_NOTES = 5;

/**
 * The content of the drawer of the phone layout (#152, #1407), in the `drawer` slot of `hx-mobile-shell`, which
 * slides in from the left over the note. At the top the vault
 * (a tap lists the other vaults, clone, open file and open folder), then a segmented control *Files | Search |
 * Bookmarks* with one section at a time (Files starts with the recently opened notes), and a footer with *Sync*
 * (in a vault with a Git repository) and *Settings*. The backlinks are in the note sheet (#1406).
 */
@Component({
  selector: "app-mobile-drawer",
  imports: [
    HxButton,
    HxList,
    HxListRow,
    HxSelectButton,
    BookmarksComponent,
    SidebarComponent,
    SearchComponent,
  ],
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
  protected readonly workspace = inject(WorkspaceService);
  protected readonly git = inject(GitService);
  private readonly settings = inject(SettingsService);
  private readonly switcher = inject(SwitcherService);
  private readonly noteSheet = inject(NoteSheetService);
  private readonly syncSheet = inject(SyncSheetService);

  readonly failed = output<string>();
  readonly warned = output<string>();

  private touchStart: TouchPoint | null = null;

  /** False on iOS, which has no folder picker. */
  protected readonly picksFolder = !isIos();

  protected readonly sections: { id: DrawerSection; label: string }[] = [
    { id: "files", label: $localize`:@@mobile.drawer.files:Files` },
    { id: "search", label: $localize`:@@mobile.drawer.search:Search` },
    { id: "bookmarks", label: $localize`:@@mobile.drawer.bookmarks:Bookmarks` },
  ];

  protected readonly inVault = computed(() => this.workspace.vaultRoot() !== null);

  protected readonly vaultName = computed(() => {
    const root = this.workspace.vaultRoot() ?? this.workspace.root();
    return root === null ? $localize`:@@mobile.drawer.noVault:No vault` : basename(root);
  });

  /** The vaults in Documents on iOS; null until read. */
  private readonly deviceVaults = signal<string[] | null>(null);

  /** The other vaults to switch to: on iOS those in Documents, elsewhere the recent ones. */
  protected readonly vaults = computed(() => {
    const current = this.workspace.vaultRoot();
    const paths = isIos() ? (this.deviceVaults() ?? []) : this.settings.recentVaults();
    return paths.filter((p) => p !== current).map((path) => ({ path, name: basename(path) }));
  });

  protected readonly recentNotes = computed(() =>
    this.switcher
      .recentNotes()
      .slice(0, DRAWER_RECENT_NOTES)
      .map((path) => ({ path, label: fileLabel(path) })),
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
    // No drawer over the note sheet or the sync sheet.
    if (action === "open" && !this.noteSheet.visible() && !this.syncSheet.visible())
      this.drawer.open();
    else if (action === "close") this.drawer.close();
  }

  protected showSection(section: unknown): void {
    if (section === "files" || section === "search" || section === "bookmarks")
      this.drawer.section.set(section);
  }

  protected toggleVaults(): void {
    const open = !this.drawer.vaultsOpen();
    this.drawer.vaultsOpen.set(open);
    if (open && isIos()) void this.loadDeviceVaults();
  }

  private async loadDeviceVaults(): Promise<void> {
    try {
      this.deviceVaults.set(await backend.deviceVaults());
    } catch (err) {
      this.failed.emit(commandErrorMessage(err));
    }
  }

  protected openVault(path: string): void {
    void this.attempt(async () => {
      if (!(await this.workspace.openRecent(path))) throw new Error(missingMessage([path]));
    });
  }

  protected openRecentNote(relative: string): void {
    const root = this.workspace.vaultRoot();
    if (root !== null) void this.attempt(() => this.doc.open(joinPath(root, relative)));
  }

  /** Runs a command that opens a page or a dialog of its own (clone, settings) and gets out of its way. */
  protected run(id: string): void {
    this.commands.execute(id);
    this.drawer.close();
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
