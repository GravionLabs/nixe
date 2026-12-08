import { CaptureShortcutService } from "./core/capture/capture-shortcut.service";
import {
  Component,
  computed,
  effect,
  inject,
  isDevMode,
  untracked,
  viewChildren,
} from "@angular/core";
import { HxActivityBar, HxAppShell, type HxActivityBarItem } from "@gravionlabs/helix-app/frame";
import { HxUpdateService } from "@gravionlabs/helix-app";
import {
  HxButton,
  HxConfirmDialog,
  HxMessageService,
  HxToast,
  HxTooltip,
} from "@gravionlabs/helix-ui";
import { getCurrentWindow } from "@tauri-apps/api/window";

import { STDIN_FILE_SUFFIX } from "./core/file/backend";
import { LogActionsService } from "./core/log/log-actions.service";
import { EditorService } from "./core/editor/editor.service";
import { PaletteService } from "./core/commands/palette.service";
import { ShortcutService } from "./core/commands/shortcut.service";
import { DocumentService } from "./core/file/document.service";
import { BookmarksService } from "./core/bookmarks/bookmarks.service";
import { SavedSearchesService } from "./core/index/saved-searches.service";
import { HighlightsService } from "./core/highlights/highlights.service";
import { CloneService } from "./core/git/clone.service";
import { NewVaultService } from "./core/workspace/new-vault.service";
import { VaultProfilesService } from "./core/workspace/vault-profiles.service";
import { GitService } from "./core/git/git.service";
import { SettingsPageService } from "./core/settings/settings-page.service";
import { detectPlatform } from "./core/appearance/appearance-core";
import { isMobileLayout } from "./core/shell/mobile-layout";
import { breadcrumb } from "./features/toolbar/breadcrumb";
import { MobileBarComponent } from "./features/mobile-bar/mobile-bar.component";
import { MobileDrawerComponent } from "./features/mobile-drawer/mobile-drawer.component";
import { overlaysNote, clampPanelWidth } from "./core/panel/panel-width";
import { TerminalPanelComponent } from "./features/terminal/terminal-panel.component";
import { TerminalService } from "./core/terminal/terminal.service";
import { PanelResizerComponent } from "./features/panel-resizer/panel-resizer.component";
import { SettingsService } from "./core/settings/settings.service";
import { ComposerService } from "./core/composer/composer.service";
import { SwitcherService } from "./core/switcher/switcher.service";
import { RootChoiceComponent } from "./features/workspace/root-choice.component";
import { WorkspacesService, skippedMessage } from "./core/workspace/workspaces.service";
import { VaultUndoService } from "./core/workspace/vault-undo.service";
import { RecentPickerService } from "./core/workspace/recent-picker.service";
import { WorkspaceService } from "./core/workspace/workspace.service";
import { BacklinksComponent } from "./features/backlinks/backlinks.component";
import { RelatedComponent } from "./features/related/related.component";
import { LinkPreviewComponent } from "./features/link-preview/link-preview.component";
import { OutlineComponent } from "./features/outline/outline.component";
import { PropertiesPanelComponent } from "./features/properties/properties-panel.component";
import { PaletteComponent } from "./features/palette/palette.component";
import { SearchComponent } from "./features/search/search.component";
import { ComposerComponent } from "./features/composer/composer.component";
import { SidebarComponent } from "./features/sidebar/sidebar.component";
import { PluginViewComponent } from "./features/sidebar/plugin-view.component";
import { PluginModalComponent } from "./features/plugin-modal/plugin-modal.component";
import { PluginModals } from "./core/plugins/plugin-modals";
import { CloneComponent } from "./features/clone/clone.component";
import { NewVaultComponent } from "./features/new-vault/new-vault.component";
import { SaveVaultProfileComponent } from "./features/vault-profiles/save-vault-profile.component";
import { VaultProfilesComponent } from "./features/vault-profiles/vault-profiles.component";
import { FolderRoleComponent } from "./features/folder-role/folder-role.component";
import { LinkActionsService } from "./features/links/link-actions.service";
import { LinkDialogComponent } from "./features/links/link-dialog.component";
import { NewLinkComponent } from "./features/links/new-link.component";
import { FolderRolesService } from "./core/workspace/folder-roles.service";
import { NewLinkService } from "./core/links/new-link.service";
import { VaultSkillsService } from "./core/workspace/vault-skills.service";
import { ConflictBarComponent } from "./features/conflict-bar/conflict-bar.component";
import { GitComponent } from "./features/git/git.component";
import { BasesViewComponent } from "./features/bases/bases-view.component";
import { BookmarksComponent } from "./features/bookmarks/bookmarks.component";
import { HistoryComponent } from "./features/history/history.component";
import { StatusBarComponent } from "./features/status-bar/status-bar.component";
import { EditorSpikeComponent } from "./features/editor-spike/editor-spike.component";
import { GitSpikeComponent } from "./features/git-spike/git-spike.component";
import { ToolbarComponent } from "./features/toolbar/toolbar.component";
import { StartComponent } from "./features/start/start.component";
import { WorkspaceComponent } from "./features/workspace/workspace.component";
import { AppActionsService } from "./core/shell/app-actions.service";
import { AppEventsService } from "./core/shell/app-events.service";
import { PanelStateService } from "./core/shell/panel-state.service";
import { AppCommandsService } from "./core/commands/app-commands.service";
import { TabsService } from "./core/tabs/tabs.service";
import { ShellService } from "./core/shell/shell.service";
import { NavIconDirective } from "./nav-icon.directive";
import { ScriptsService } from "./core/scripts/scripts.service";
import { ScriptTriggersService } from "./core/scripts/script-triggers.service";
import { ScriptOfferedDialogComponent } from "./features/scripts/script-offered-dialog.component";
import { ScriptInputsDialogComponent } from "./features/scripts/script-inputs-dialog.component";
import { ScriptNameDialogComponent } from "./features/scripts/script-name-dialog.component";
import { HighlightCommentDialogComponent } from "./features/highlights/highlight-comment-dialog.component";
import { ScriptsListComponent } from "./features/scripts/scripts-list.component";
import { SkillsListComponent } from "./features/skills/skills-list.component";
import { TasksComponent } from "./features/tasks/tasks.component";
import { SkillRunDialogComponent } from "./features/skills/skill-run-dialog.component";
import { SkillsService } from "./core/skills/skills.service";
import { ScriptResultComponent } from "./features/scripts/script-result.component";
import { ScriptTrustDialogComponent } from "./features/scripts/script-trust-dialog.component";

@Component({
  selector: "app-root",
  imports: [
    MobileBarComponent,
    MobileDrawerComponent,
    HxToast,
    HxTooltip,
    HxConfirmDialog,
    PanelResizerComponent,
    TerminalPanelComponent,
    BasesViewComponent,
    BookmarksComponent,
    HxActivityBar,
    HxAppShell,
    NavIconDirective,
    LinkPreviewComponent,
    OutlineComponent,
    PropertiesPanelComponent,
    BacklinksComponent,
    RelatedComponent,
    CloneComponent,
    NewVaultComponent,
    VaultProfilesComponent,
    SaveVaultProfileComponent,
    FolderRoleComponent,
    LinkDialogComponent,
    NewLinkComponent,
    ConflictBarComponent,
    GitComponent,
    HistoryComponent,
    StatusBarComponent,
    PaletteComponent,
    SearchComponent,
    ComposerComponent,
    EditorSpikeComponent,
    GitSpikeComponent,
    ToolbarComponent,
    SidebarComponent,
    PluginViewComponent,
    PluginModalComponent,
    StartComponent,
    WorkspaceComponent,
    RootChoiceComponent,
    ScriptInputsDialogComponent,
    ScriptNameDialogComponent,
    HighlightCommentDialogComponent,
    ScriptResultComponent,
    ScriptsListComponent,
    SkillsListComponent,
    TasksComponent,
    SkillRunDialogComponent,
    ScriptTrustDialogComponent,
    ScriptOfferedDialogComponent,
    HxButton,
  ],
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
  protected readonly doc = inject(DocumentService);
  protected readonly workspace = inject(WorkspaceService);
  protected readonly settings = inject(SettingsService);
  protected readonly terminal = inject(TerminalService);
  private readonly captureShortcut = inject(CaptureShortcutService);
  protected readonly editor = inject(EditorService);
  protected readonly tabs = inject(TabsService);
  /** Registers the commands that select a view (toggle sidebar, search, files, Git). */
  protected readonly shell = inject(ShellService);
  protected readonly pluginModals = inject(PluginModals);
  protected readonly git = inject(GitService);
  protected readonly cloneVault = inject(CloneService);
  protected readonly newVault = inject(NewVaultService);
  protected readonly vaultProfiles = inject(VaultProfilesService);
  protected readonly folderRoles = inject(FolderRolesService);
  protected readonly newLink = inject(NewLinkService);
  protected readonly linkActions = inject(LinkActionsService);
  protected readonly updater = inject(HxUpdateService);
  protected readonly switcher = inject(SwitcherService);
  protected readonly composer = inject(ComposerService);
  private readonly bookmarks = inject(BookmarksService);
  private readonly savedSearches = inject(SavedSearchesService);
  protected readonly highlights = inject(HighlightsService);
  private readonly vaultUndo = inject(VaultUndoService);
  protected readonly palette = inject(PaletteService);
  protected readonly recent = inject(RecentPickerService);
  private readonly workspaces = inject(WorkspacesService);
  protected readonly settingsPage = inject(SettingsPageService);
  /** Registers the commands of the agent scripts. */
  protected readonly scripts = inject(ScriptsService);
  /** Follows the folder triggers of the agent scripts from the start. */
  protected readonly scriptTriggers = inject(ScriptTriggersService);
  /** The skills of the vault; its notice shows as a toast. */
  protected readonly skills = inject(SkillsService);

  protected readonly gitSpike = isDevMode();
  private readonly messages = inject(HxMessageService);
  private readonly actions = inject(AppActionsService);
  private readonly events = inject(AppEventsService);
  private readonly panelState = inject(PanelStateService);
  private readonly appCommands = inject(AppCommandsService);

  private readonly icons = viewChildren(NavIconDirective);

  /** The activity bar items with their icons: the registry names an icon, the templates draw it. */
  protected readonly barItems = computed(() => {
    const templates = new Map(this.icons().map((i) => [i.name(), i.template]));
    return this.shell.items().map((item) => ({
      ...item,
      icon: typeof item.icon === "string" ? (templates.get(item.icon) ?? item.icon) : item.icon,
    }));
  });

  /** The right rail: the views of the note panel; the icons come from the same templates. */
  protected readonly panelItems = computed<HxActivityBarItem[]>(() => {
    const templates = new Map(this.icons().map((i) => [i.name(), i.template]));
    return this.panelState.views().map((view) => ({
      ...view,
      position: "top",
      icon: templates.get(view.icon) ?? view.icon,
    }));
  });

  protected readonly windowWidth = this.events.windowWidth;

  private readonly platform = detectPlatform(navigator.userAgent);

  /** The phone layout (#122): bottom bar and menu instead of the toolbar. */
  protected readonly mobile = computed(() => isMobileLayout(this.windowWidth(), this.platform));
  /** The name of the open note, the only thing the top shows on a phone. */
  protected readonly title = computed(
    () => breadcrumb(this.doc.path(), this.workspace.vaultRoot()).at(-1)?.label ?? "",
  );

  /** Width the sidebar takes right now. */
  protected readonly sidebarShown = computed(() =>
    this.shell.shownView() === null ? 0 : this.settings.sidebarWidth(),
  );
  /** Too narrow for the panel next to a note of 320px: the panel floats over the note. */
  protected readonly panelOverlays = computed(() =>
    overlaysNote(this.windowWidth(), this.sidebarShown()),
  );
  /** The stored width within what the window allows. */
  protected readonly panelWidthShown = computed(() =>
    clampPanelWidth(this.settings.panelWidth(), this.windowWidth(), this.sidebarShown()),
  );

  protected readonly linksAvailable = this.panelState.linksAvailable;
  protected readonly pdfActive = this.panelState.pdfActive;
  protected readonly showPanel = this.panelState.showPanel;
  protected readonly showRail = this.panelState.showRail;
  protected readonly panelTab = this.panelState.panelTab;

  /** The shell selected a view of the right panel. */
  protected selectPanelTab(id: string | null): void {
    const view = this.panelState.views().find((v) => v.id === id);
    if (view) this.settings.showPanelTab(view.id);
  }

  /** The shell opened or closed the right panel; it opens on the view that is shown. */
  protected setPanelOpen(open: boolean): void {
    if (open) this.settings.showPanelTab(this.panelTab());
    else this.settings.closePanel();
  }

  constructor() {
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

  protected readonly savedText = $localize`:@@app.saved:Saved`;
  protected readonly panelLabel = $localize`:@@app.panel.label:Note panel`;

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
