import { CaptureShortcutService } from "./core/capture/capture-shortcut.service";
import { Component, computed, effect, inject, untracked } from "@angular/core";
import { HxUpdateService } from "@gravionlabs/helix-app";
import { HxMessageService } from "@gravionlabs/helix-ui";
import { getCurrentWindow } from "@tauri-apps/api/window";

import { STDIN_FILE_SUFFIX } from "./core/file/backend";
import { LogActionsService } from "./core/log/log-actions.service";
import { ShortcutService } from "./core/commands/shortcut.service";
import { EditorService } from "./core/editor/editor.service";
import { PanelStateService } from "./core/shell/panel-state.service";
import { DocumentService } from "./core/file/document.service";
import { BookmarksService } from "./core/bookmarks/bookmarks.service";
import { SavedSearchesService } from "./core/index/saved-searches.service";
import { HighlightsService } from "./core/highlights/highlights.service";
import { GitService } from "./core/git/git.service";
import { SettingsPageService } from "./core/settings/settings-page.service";
import { detectPlatform } from "./core/appearance/appearance-core";
import { isMobileLayout } from "./core/shell/mobile-layout";
import { TerminalService } from "./core/terminal/terminal.service";
import { SettingsService } from "./core/settings/settings.service";
import { SwitcherService } from "./core/switcher/switcher.service";
import { WorkspacesService, skippedMessage } from "./core/workspace/workspaces.service";
import { VaultUndoService } from "./core/workspace/vault-undo.service";
import { RecentPickerService } from "./core/workspace/recent-picker.service";
import { WorkspaceService } from "./core/workspace/workspace.service";
import { VaultSkillsService } from "./core/workspace/vault-skills.service";
import { AppActionsService } from "./core/shell/app-actions.service";
import { AppEventsService } from "./core/shell/app-events.service";
import { AppCommandsService } from "./core/commands/app-commands.service";
import { TabsService } from "./core/tabs/tabs.service";
import { AndroidUpdateNotice } from "./core/updater/android-update-notice";
import { ShellService } from "./core/shell/shell.service";
import { ScriptsService } from "./core/scripts/scripts.service";
import { ScriptTriggersService } from "./core/scripts/script-triggers.service";
import { SkillsService } from "./core/skills/skills.service";
import { AppOverlaysComponent } from "./features/app-overlays/app-overlays.component";
import { DesktopShellComponent } from "./features/desktop-shell/desktop-shell.component";
import { MobileShellComponent } from "./features/mobile-shell/mobile-shell.component";

/**
 * The root (#1403): picks the shell by the shell kind (`isMobileLayout`), renders the overlays of both
 * and runs what the whole app needs once (notices, window title, key handling, commands).
 */
@Component({
  selector: "app-root",
  imports: [AppOverlaysComponent, DesktopShellComponent, MobileShellComponent],
  templateUrl: "./app.component.html",
  styleUrl: "./app.component.css",
  host: {
    "(document:keydown)": "onKeydown($event)",
    "(window:resize)": "onResize()",
    "[class.mobile]": "mobile()",
  },
})
export class AppComponent {
  private readonly logActions = inject(LogActionsService);
  private readonly doc = inject(DocumentService);
  private readonly workspace = inject(WorkspaceService);
  private readonly settings = inject(SettingsService);
  private readonly terminal = inject(TerminalService);
  private readonly captureShortcut = inject(CaptureShortcutService);
  private readonly tabs = inject(TabsService);
  private readonly switcher = inject(SwitcherService);
  private readonly bookmarks = inject(BookmarksService);
  private readonly savedSearches = inject(SavedSearchesService);
  private readonly highlights = inject(HighlightsService);
  private readonly vaultUndo = inject(VaultUndoService);
  private readonly recent = inject(RecentPickerService);
  private readonly workspaces = inject(WorkspacesService);
  private readonly settingsPage = inject(SettingsPageService);
  private readonly scripts = inject(ScriptsService);
  private readonly skills = inject(SkillsService);

  private readonly messages = inject(HxMessageService);
  private readonly actions = inject(AppActionsService);
  private readonly events = inject(AppEventsService);
  private readonly appCommands = inject(AppCommandsService);

  private readonly platform = detectPlatform(navigator.userAgent);

  /** The shell kind: the phone layout (#122) on iOS and in a narrow window, the desktop shell elsewhere. */
  protected readonly mobile = computed(() =>
    isMobileLayout(this.events.windowWidth(), this.platform),
  );

  constructor() {
    // Registers the commands that select a view (toggle sidebar, search, files, Git).
    inject(ShellService);
    // Follows the folder triggers of the agent scripts from the start.
    inject(ScriptTriggersService);
    // Created at the start as before the split, whichever shell shows.
    inject(GitService);
    inject(HxUpdateService);
    // A phone with Android has no status bar: a notice tells the result of a manual update check.
    if (this.platform === "android") inject(AndroidUpdateNotice);
    inject(EditorService);
    inject(PanelStateService);
    // Registers the command "Update vault skills".
    inject(VaultSkillsService);
    // Applies the user's shortcuts to the key handling and the native menu.
    inject(ShortcutService);

    effect(() => {
      const path = this.doc.path();
      if (path) untracked(() => this.switcher.noteOpened(path));
    });

    effect(() => {
      const name = this.doc.path()?.endsWith(STDIN_FILE_SUFFIX) ? "stdin" : this.doc.fileName();
      void getCurrentWindow().setTitle(name ? `${name} – Nixe` : "Nixe");
    });

    // Keep the tree in sync with navigation via links and history.
    effect(() => {
      const path = this.doc.path();
      if (path) void this.workspace.reveal(path);
    });

    effect(() => {
      const error = this.captureShortcut.error();
      if (error !== null)
        untracked(() =>
          this.showToast($localize`:@@app.captureShortcut.error:Capture shortcut: ${error}:error:`),
        );
    });

    effect(() => {
      const notice = this.terminal.notice();
      if (notice === null) return;
      untracked(() => {
        this.showToast(notice);
        this.terminal.notice.set(null);
      });
    });

    effect(() => {
      const notice = this.skills.notice();
      if (notice === null) return;
      untracked(() => {
        this.showToast(notice);
        this.skills.notice.set(null);
      });
    });

    effect(() => {
      const notice = this.scripts.notice();
      if (notice === null) return;
      untracked(() => {
        this.showToast(notice);
        this.scripts.notice.set(null);
      });
    });

    effect(() => {
      const notice = this.tabs.notice();
      if (notice === null) return;
      untracked(() => {
        this.showToast(notice);
        this.tabs.notice.set(null);
      });
    });

    effect(() => {
      const notice = this.bookmarks.notice();
      if (notice === null) return;
      untracked(() => {
        this.showToast(notice);
        this.bookmarks.notice.set(null);
      });
    });

    effect(() => {
      const notice = this.savedSearches.notice();
      if (notice === null) return;
      untracked(() => {
        this.showToast(notice);
        this.savedSearches.notice.set(null);
      });
    });

    effect(() => {
      const notice = this.highlights.notice();
      if (notice === null) return;
      untracked(() => {
        if (notice.error) this.showError(notice.text);
        else if (notice.undo) {
          const undo = notice.undo;
          this.messages.add({
            severity: "info",
            summary: notice.text,
            life: 8000,
            action: { label: $localize`:@@app.undo:Undo`, run: undo },
          });
        } else this.showToast(notice.text);
        this.highlights.notice.set(null);
      });
    });

    effect(() => {
      const notice = this.recent.notice();
      if (notice === null) return;
      untracked(() => {
        this.showToast(notice);
        this.recent.notice.set(null);
      });
    });

    effect(() => {
      const notice = this.workspace.notice();
      if (notice === null) return;
      untracked(() => {
        this.showToast(notice);
        this.workspace.notice.set(null);
      });
    });

    effect(() => {
      const failed = this.workspaces.loadFailed();
      if (failed === null) return;
      untracked(() => {
        this.showError(failed);
        this.workspaces.loadFailed.set(null);
      });
    });

    effect(() => {
      const locked = this.workspaces.lockedNotice();
      if (locked === null) return;
      untracked(() => {
        const names = locked.join(", ");
        this.messages.add({
          severity: "warn",
          summary: $localize`:@@workspace.locked:Nixe has no access to these folders of the workspace yet: ${names}:names:`,
          sticky: true,
          action: {
            label: $localize`:@@app.allowAccess:Allow access`,
            run: () => void this.run(() => this.workspaces.allowFolders()),
          },
        });
        this.workspaces.lockedNotice.set(null);
      });
    });

    effect(() => {
      const skipped = this.workspaces.skipped();
      if (skipped === null) return;
      untracked(() => {
        this.messages.add({
          severity: "warn",
          summary: skippedMessage(skipped),
          sticky: true,
          action: {
            label: $localize`:@@app.setVariable:Set variable`,
            run: () =>
              void this.run(async () => {
                this.tabs.openView("settings");
                await this.settingsPage.open();
                this.settingsPage.select("locations");
              }),
          },
        });
        this.workspaces.skipped.set(null);
      });
    });

    effect(() => {
      const notice = this.vaultUndo.notice();
      if (notice === null) return;
      untracked(() => {
        if (notice.error) this.showError(notice.text);
        else if (notice.undo) {
          this.messages.add({
            severity: "info",
            summary: notice.text,
            life: 8000,
            action: {
              label: $localize`:@@app.undo:Undo`,
              run: notice.run ?? (() => void this.vaultUndo.undo()),
            },
          });
        } else this.showToast(notice.text);
        this.vaultUndo.notice.set(null);
      });
    });

    // The level of the log applies at once, also the one read from the settings file.
    effect(() => {
      const level = this.settings.logLevel();
      untracked(() => void this.logActions.setLevel(level));
    });
    void this.logActions.loadFolder();

    this.appCommands.register();
    void this.events.initDesktopIntegration();
  }

  /** A short notice; messages stack and go away by themselves. */
  protected showToast(message: string): void {
    this.actions.showToast(message);
  }

  /** An error stays until the user closes it. */
  protected showError(message: string): void {
    this.actions.showError(message);
  }

  protected async run(action: () => Promise<unknown>): Promise<void> {
    await this.actions.run(action);
  }

  protected onKeydown(event: KeyboardEvent): void {
    this.events.onKeydown(event);
  }

  protected onResize(): void {
    this.events.onResize();
  }
}
