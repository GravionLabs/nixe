import {
  Component,
  Input,
  computed,
  effect,
  inject,
  output,
  signal,
  untracked,
} from "@angular/core";
import {
  HxGroupedFooter,
  HxGroupedGroup,
  HxGroupedIcon,
  HxGroupedList,
  HxGroupedRow,
  HxGroupedValue,
} from "@gravionlabs/helix-app";
import { HxListRow, HxSelectButton, HxSelectButtonOption } from "@gravionlabs/helix-ui";

import { detectPlatform, isMobileOs } from "../../core/appearance/appearance-core";
import { CommandRegistry } from "../../core/commands/command-registry";
import { backend } from "../../core/file/backend";
import { DocumentService } from "../../core/file/document.service";
import { GitService } from "../../core/git/git.service";
import { commandErrorMessage } from "../../core/i18n/command-error";
import { basename } from "../../core/markdown/paths";
import {
  isDrawerSection,
  MobileDrawerService,
  swipeAction,
} from "../../core/shell/mobile-drawer.service";
import type { DrawerSection, TouchPoint } from "../../core/shell/mobile-drawer.service";
import { SettingsService } from "../../core/settings/settings.service";
import { findView } from "../../core/shell/views";
import { TabsService } from "../../core/tabs/tabs.service";
import { missingMessage } from "../../core/workspace/recent-picker.service";
import { WorkspaceService } from "../../core/workspace/workspace.service";
import { BasesViewComponent } from "../bases/bases-view.component";
import { BookmarksComponent } from "../bookmarks/bookmarks.component";
import { GitComponent } from "../git/git.component";
import { HistoryComponent } from "../history/history.component";
import { NoteSheetService } from "../note-sheet/note-sheet.service";
import { SearchComponent } from "../search/search.component";
import { SyncSheetService } from "../sync-indicator/sync-sheet.service";
import { SidebarComponent } from "../sidebar/sidebar.component";
import { TagsComponent } from "../tags/tags.component";
import { TasksComponent } from "../tasks/tasks.component";

/**
 * The content of the drawer of the phone layout (#152, #1407), in the `drawer` slot of `hx-mobile-shell`, which
 * slides in from the left over the note. At the top the vault
 * (a tap lists the other vaults, clone, open file and open folder), then a segmented control of icons for Files,
 * Search, Bookmarks, Tasks, Tags, Bases, Git and Note history (the last two in a vault under Git, #1624) with one
 * section at a time (Files is the file tree), and a footer with *Sync*
 * (in a vault with a Git repository, its value the last result) and *Settings*. The commands are rows of
 * `hx-grouped-list`s in the groups vault, sync and app (#1460). The backlinks are in the note sheet (#1406).
 */
@Component({
  selector: "app-mobile-drawer",
  imports: [
    HxGroupedFooter,
    HxGroupedGroup,
    HxGroupedIcon,
    HxGroupedList,
    HxGroupedRow,
    HxGroupedValue,
    HxListRow,
    HxSelectButton,
    HxSelectButtonOption,
    BasesViewComponent,
    BookmarksComponent,
    GitComponent,
    HistoryComponent,
    SidebarComponent,
    SearchComponent,
    TagsComponent,
    TasksComponent,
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
  private readonly noteSheet = inject(NoteSheetService);
  private readonly syncSheet = inject(SyncSheetService);
  private readonly tabs = inject(TabsService);

  readonly failed = output<string>();
  readonly warned = output<string>();

  /** False while the left edge swipe goes back (the settings, #1460): it then does not open the drawer. */
  @Input() swipeOpens = true;

  private touchStart: TouchPoint | null = null;

  /** False on iOS and Android, which have no folder picker. */
  protected readonly picksFolder = !isMobileOs();
  /** The document camera of *Scan document* exists on iOS only (#1399). */
  protected readonly scans = detectPlatform(navigator.userAgent) === "ios";

  protected readonly savedText = $localize`:@@app.saved:Saved`;

  /** The label is the accessible name and the tooltip; the button shows the icon, the `d` of its path. */
  private readonly allSections: { id: DrawerSection; label: string; icon: string }[] = [
    {
      id: "files",
      label: $localize`:@@mobile.drawer.files:Files`,
      icon: "M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z",
    },
    {
      id: "search",
      label: $localize`:@@mobile.drawer.search:Search`,
      icon: "M11 4a7 7 0 1 0 0 14a7 7 0 0 0 0-14zM20 20l-4-4",
    },
    {
      id: "bookmarks",
      label: $localize`:@@mobile.drawer.bookmarks:Bookmarks`,
      icon: "M6 4h12v17l-6-4-6 4z",
    },
    {
      id: "tasks",
      label: findView("tasks")!.label,
      icon: "M6 4h12a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2zM8 12l3 3 5-6",
    },
    {
      id: "tags",
      label: findView("tags")!.label,
      icon: "M4 4h7l9 9-7 7-9-9zM8.5 8.5h.01",
    },
    {
      id: "bases",
      label: findView("bases")!.label,
      icon: "M5 4h14a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2zM3 9h18M3 14h18M9 9v11",
    },
    {
      id: "git",
      label: findView("git")!.label,
      icon: "M6 3.5a2.5 2.5 0 1 0 0 5a2.5 2.5 0 1 0 0-5zM6 15.5a2.5 2.5 0 1 0 0 5a2.5 2.5 0 1 0 0-5zM18 6.5a2.5 2.5 0 1 0 0 5a2.5 2.5 0 1 0 0-5zM6 8.5v7M18 11.5c0 4-6 3-11 5",
    },
    {
      id: "history",
      label: findView("history")!.label,
      icon: "M3 12a9 9 0 1 0 3-6.7L3 8M3 3v5h5M12 7v5l3 2",
    },
  ];

  /** Git and the history are for a vault under Git. */
  protected readonly sections = computed(() =>
    this.allSections.filter((s) => !findView(s.id)?.needsGit || this.git.available()),
  );

  /** The shown section: the chosen one, or the files when it is not offered or there is no vault. */
  protected readonly section = computed<DrawerSection>(() => {
    const chosen = this.drawer.section();
    return this.inVault() && this.sections().some((s) => s.id === chosen) ? chosen : "files";
  });

  protected readonly inVault = computed(() => this.workspace.vaultRoot() !== null);

  protected readonly vaultName = computed(() => {
    const root = this.workspace.vaultRoot() ?? this.workspace.root();
    return root === null ? $localize`:@@mobile.drawer.noVault:No vault` : basename(root);
  });

  /** The device vaults on iOS and Android; null until read. */
  private readonly deviceVaults = signal<string[] | null>(null);

  /** The other vaults to switch to: on iOS and Android the device vaults, elsewhere the recent ones. */
  protected readonly vaults = computed(() => {
    const current = this.workspace.vaultRoot();
    const paths = isMobileOs() ? (this.deviceVaults() ?? []) : this.settings.recentVaults();
    return paths.filter((p) => p !== current).map((path) => ({ path, name: basename(path) }));
  });

  constructor() {
    // A note or a view that opens, from the tree, the search, a link, a bookmark, a comparison of versions
    // or the settings, closes the drawer.
    effect(() => {
      this.doc.path();
      this.tabs.activeTab().view();
      untracked(() => this.drawer.close());
    });
  }

  protected onTouchStart(event: TouchEvent): void {
    const t = event.touches[0];
    // Decided here: by the end of the swipe, going back may have left the settings.
    this.touchStart =
      t && (this.swipeOpens || this.drawer.visible()) ? { x: t.clientX, y: t.clientY } : null;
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
    if (isDrawerSection(section)) this.drawer.section.set(section);
  }

  protected toggleVaults(): void {
    const open = !this.drawer.vaultsOpen();
    this.drawer.vaultsOpen.set(open);
    if (open && isMobileOs()) void this.loadDeviceVaults();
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
