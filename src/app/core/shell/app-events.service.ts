import { Injectable, inject, signal } from "@angular/core";
import { listen } from "@tauri-apps/api/event";
import { getCurrentWebview } from "@tauri-apps/api/webview";

import { AutoSyncService } from "../git/auto-sync.service";
import { BookmarksService } from "../bookmarks/bookmarks.service";
import { CommandRegistry } from "../commands/command-registry";
import { EditorService } from "../editor/editor.service";
import {
  EXPORT_EVENT,
  FILE_CHANGED_EVENT,
  MENU_EVENT,
  OPEN_FILE_EVENT,
  ROOTS_CHANGED_EVENT,
  SHARE_SAVED_EVENT,
  VAULT_CHANGED_EVENT,
  VAULT_RESCANNED_EVENT,
  type VaultChange,
} from "../file/backend";
import { IndexService } from "../index/index.service";
import { missingMessage, RecentPickerService } from "../workspace/recent-picker.service";
import { ScriptsService } from "../scripts/scripts.service";
import { SkillsService } from "../skills/skills.service";
import { SettingsService } from "../settings/settings.service";
import { reloadVaultTabs } from "../tabs/rescan-tabs";
import { TabsService } from "../tabs/tabs.service";
import { WorkspaceService } from "../workspace/workspace.service";
import { WorkspacesService } from "../workspace/workspaces.service";
import { AppActionsService } from "./app-actions.service";
import { CloseCoordinatorService } from "./close-coordinator.service";
import { FocusService } from "./focus.service";
import { ReleaseNotesService } from "../updater/release-notes.service";

const sharedSaved = (count: number): string =>
  count === 1
    ? $localize`:@@share.saved.one:${count}:count: shared item saved to the inbox`
    : $localize`:@@share.saved.other:${count}:count: shared items saved to the inbox`;

/** The keys, the window size and the events of the desktop shell (menu, files, drag and drop). */
@Injectable({ providedIn: "root" })
export class AppEventsService {
  private readonly actions = inject(AppActionsService);
  private readonly commands = inject(CommandRegistry);
  private readonly focus = inject(FocusService);
  private readonly tabs = inject(TabsService);
  private readonly workspace = inject(WorkspaceService);
  private readonly workspaces = inject(WorkspacesService);
  private readonly scripts = inject(ScriptsService);
  private readonly skills = inject(SkillsService);
  private readonly index = inject(IndexService);
  private readonly bookmarks = inject(BookmarksService);
  private readonly autoSync = inject(AutoSyncService);
  private readonly close = inject(CloseCoordinatorService);
  private readonly editor = inject(EditorService);
  private readonly settings = inject(SettingsService);
  private readonly recent = inject(RecentPickerService);
  private readonly releaseNotes = inject(ReleaseNotesService);

  readonly windowWidth = signal(window.innerWidth);

  onResize(): void {
    this.windowWidth.set(window.innerWidth);
  }

  /** Keys the webview handles itself; the native menu accelerators cover the other shortcuts. */
  onKeydown(event: KeyboardEvent): void {
    if (this.focus.handleEscape(event)) {
      event.preventDefault();
      return;
    }
    const command = this.commands.findByKey(event);
    if (command && this.commands.execute(command.id)) event.preventDefault();
  }

  async initDesktopIntegration(): Promise<void> {
    const { actions } = this;
    // Desktop-only listeners must not stop the pending file from opening
    // (on iOS some of them are unavailable).
    try {
      await listen(OPEN_FILE_EVENT, () => void actions.openPending());
      // Before the last folder is restored below: opening it saves the share queue.
      await listen<number>(SHARE_SAVED_EVENT, (e) => actions.showToast(sharedSaved(e.payload)));
      await listen(EXPORT_EVENT, () => void actions.runPendingExport());
      await listen<string>(FILE_CHANGED_EVENT, (e) => void this.tabs.onExternalChange(e.payload));
      await listen(ROOTS_CHANGED_EVENT, () => void this.workspace.reloadExtraRoots());
      await listen<VaultChange[]>(VAULT_CHANGED_EVENT, (e) => {
        const root = this.workspace.vaultRoot();
        if (root) void this.tabs.onVaultChanged(root, e.payload ?? []);
        void this.workspace.onVaultChanged(e.payload ?? []);
        void this.scripts.onVaultChanged(e.payload ?? []);
        void this.skills.onVaultChanged(e.payload ?? []);
      });
      await listen(VAULT_RESCANNED_EVENT, () => {
        const root = this.workspace.vaultRoot();
        if (root) void reloadVaultTabs(this.tabs, root);
        void this.workspace.queueTreeReload();
        void this.scripts.refresh();
        void this.skills.onVaultRescanned();
      });
      await this.index.init();
      await this.bookmarks.init();
      await this.workspaces.refreshSaved();
      await this.autoSync
        .listenWindow()
        .catch((err: unknown) => console.warn("window events unavailable", err));
      await this.close
        .listen()
        .catch((err: unknown) => console.warn("window close unavailable", err));
      await listen<string>(MENU_EVENT, (e) => this.commands.execute(e.payload));

      await getCurrentWebview().onDragDropEvent((event) => {
        if (event.payload.type !== "drop") return;
        const paths = event.payload.paths;
        if (!paths[0]) return;
        const handle = this.editor.editing() ? this.editor.handle : null;
        if (handle) void actions.run(() => handle.attachPaths(paths));
        else void actions.openPath(paths[0]);
      });
    } catch (err) {
      console.warn("desktop integration unavailable", err);
    }

    // A headless `nixe export` shows no window and needs nothing else to start.
    if ((await actions.runPendingExport())?.headless) return;
    // After the headless export, which nobody sees: the notice would count as shown.
    this.releaseNotes.announce();

    // A file or folder passed on the command line may already be waiting;
    // otherwise the last opened folder is restored.
    if (!(await actions.openPending())) {
      const last = this.settings.lastFolder();
      if (last) {
        await actions.run(async () => {
          if (!(await this.workspace.openRecent(last)))
            this.recent.notice.set(missingMessage([last]));
        });
      }
    }
  }
}
