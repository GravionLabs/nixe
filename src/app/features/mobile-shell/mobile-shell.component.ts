import { Component, DestroyRef, computed, inject } from "@angular/core";
import { HxSettingsRegistry } from "@gravionlabs/helix-app";
import { HxMobileShell } from "@gravionlabs/helix-app/workbench";
import { HxButton, HxTooltip } from "@gravionlabs/helix-ui";
import { onBackButtonPress } from "@tauri-apps/api/app";
import { exit } from "@tauri-apps/plugin-process";

import { detectPlatform } from "../../core/appearance/appearance-core";
import { CommandRegistry } from "../../core/commands/command-registry";
import { DocumentService } from "../../core/file/document.service";
import { SettingsPageService } from "../../core/settings/settings-page.service";
import { AppActionsService } from "../../core/shell/app-actions.service";
import { closeTopDialog } from "../../core/shell/close-top-dialog";
import { MobileDrawerService } from "../../core/shell/mobile-drawer.service";
import { MobileShellService } from "../../core/shell/mobile-shell.service";
import { TabsService } from "../../core/tabs/tabs.service";
import { TerminalService } from "../../core/terminal/terminal.service";
import { WorkspaceService } from "../../core/workspace/workspace.service";
import { ConflictBarComponent } from "../conflict-bar/conflict-bar.component";
import { MobileDrawerComponent } from "../mobile-drawer/mobile-drawer.component";
import { NoteBarComponent } from "../note-bar/note-bar.component";
import { NoteSheetComponent } from "../note-sheet/note-sheet.component";
import { NoteSheetService } from "../note-sheet/note-sheet.service";
import { StartComponent } from "../start/start.component";
import { SyncIndicatorComponent } from "../sync-indicator/sync-indicator.component";
import { SyncSheetComponent } from "../sync-indicator/sync-sheet.component";
import { PhotoInboxService } from "../../core/editor/photo-inbox.service";
import { SyncSheetService } from "../sync-indicator/sync-sheet.service";
import { TabOverviewComponent } from "../tab-overview/tab-overview.component";
import { TabOverviewService } from "../tab-overview/tab-overview.service";
import { TerminalPanelComponent } from "../terminal/terminal-panel.component";
import { breadcrumb } from "../toolbar/breadcrumb";
import { WorkspaceComponent } from "../workspace/workspace.component";

/**
 * The mobile shell (#1403), built on `hx-mobile-shell` without its bottom bar (#1411): a top bar with the
 * menu button, the note title, the sync state of a Git vault (`app-sync-indicator`, its sheet `app-sync-sheet`,
 * #1408) and, in a vault, the camera of *Photo to inbox* (#1407), the note, the floating note bar
 * (`app-note-bar`, #1404) in the bottom slot, the drawer with `app-mobile-drawer` in it, the note sheet
 * (`app-note-sheet`, #1406) and the tab overview (`app-tab-overview`, #1667). The settings are a
 * full-screen page: the top bar then holds back and their title, and the note bar is left out; their list has a large title, and a swipe from the left edge goes back like
 * the button (#1460). The log (#2013) is such a page too, and back closes its tab. No status bar, activity bar, sidebar, right panel or rail. On Android it also takes
 * the system back button and gesture ({@link MobileShellComponent.systemBack}, #1531).
 */
@Component({
  selector: "app-mobile-shell",
  imports: [
    HxButton,
    HxMobileShell,
    HxTooltip,
    ConflictBarComponent,
    MobileDrawerComponent,
    NoteBarComponent,
    NoteSheetComponent,
    StartComponent,
    SyncIndicatorComponent,
    SyncSheetComponent,
    TabOverviewComponent,
    TerminalPanelComponent,
    WorkspaceComponent,
  ],
  templateUrl: "./mobile-shell.component.html",
  styleUrl: "./mobile-shell.component.css",
})
export class MobileShellComponent {
  protected readonly doc = inject(DocumentService);
  protected readonly tabs = inject(TabsService);
  protected readonly terminal = inject(TerminalService);
  protected readonly drawer = inject(MobileDrawerService);
  protected readonly actions = inject(AppActionsService);
  protected readonly commands = inject(CommandRegistry);
  private readonly workspace = inject(WorkspaceService);
  private readonly settingsPage = inject(SettingsPageService);
  private readonly settingsRegistry = inject(HxSettingsRegistry);
  private readonly noteSheet = inject(NoteSheetService);
  private readonly syncSheet = inject(SyncSheetService);
  private readonly tabOverview = inject(TabOverviewService);
  private readonly photoInbox = inject(PhotoInboxService);

  protected readonly inVault = computed(() => this.workspace.vaultRoot() !== null);

  /** The settings fill the screen, with back instead of the menu button (#1407). */
  protected readonly settingsShown = computed(
    () => this.tabs.showWorkspace() && this.tabs.activeTab().view() === "settings",
  );

  /** The log, opened from the About page (#2013): a full-screen page with back, as the settings. */
  private readonly logShown = computed(
    () => this.tabs.showWorkspace() && this.tabs.activeTab().view() === "log",
  );

  /** A page with back instead of the menu button, without the note bar. */
  protected readonly fullPage = computed(() => this.settingsShown() || this.logShown());

  /** The settings on their list of pages: it has the large title (#1460). */
  protected readonly settingsList = computed(
    () => this.settingsShown() && this.settingsPage.page() === "",
  );

  /**
   * The name of the open note; in the settings the title of the open page, on their list "Settings"; on the
   * log "Log".
   */
  protected readonly title = computed(() => {
    if (this.logShown()) return $localize`:Title of the log tab@@workspaces.tab.log:Log`;
    if (!this.settingsShown())
      return breadcrumb(this.doc.path(), this.workspace.vaultRoot()).at(-1)?.label ?? "";
    const id = this.settingsPage.page();
    const page = id === "" ? undefined : this.settingsRegistry.resolve(id);
    return page?.title ?? $localize`:@@settings.region:Settings`;
  });

  constructor() {
    // The settings of the phone start with the list of pages; a link to a page sets it later (#1442). A
    // window that narrows while the settings show keeps the open page.
    if (!this.settingsShown()) this.settingsPage.page.set("");
    const shell = inject(MobileShellService);
    shell.active.set(true);
    const destroyRef = inject(DestroyRef);
    destroyRef.onDestroy(() => shell.active.set(false));
    // With a listener Tauri leaves back to the app; without one it goes back in the WebView or finishes.
    if (detectPlatform(navigator.userAgent) === "android") {
      const listener = onBackButtonPress(() => this.systemBack());
      destroyRef.onDestroy(() => void listener.then((registered) => registered.unregister()));
    }
  }

  /**
   * The system back of the phone: the first of these that applies. The topmost dialog gets *Escape*
   * ({@link closeTopDialog}); else the drawer closes; else the note, sync, tab or photo sheet; else the settings
   * go back ({@link back}); else a view tab closes; else the previous note shows; else the app ends.
   */
  private systemBack(): void {
    if (closeTopDialog()) return;
    if (this.drawer.visible()) this.drawer.close();
    else if (this.noteSheet.visible()) this.noteSheet.close();
    else if (this.syncSheet.visible()) this.syncSheet.close();
    else if (this.tabOverview.visible()) this.tabOverview.close();
    else if (this.photoInbox.choosing()) this.photoInbox.choosing.set(false);
    else if (this.settingsShown()) this.back();
    else if (this.viewShown()) this.tabs.closeTab();
    else if (this.doc.canGoBack()) void this.doc.back();
    else void this.leave();
  }

  /**
   * Ends the app once the open notes are on disk. A note that cannot be written (a failed write, an open
   * conflict) keeps the app open, so its text is not lost.
   */
  private async leave(): Promise<void> {
    const editors = this.tabs.panes().flatMap((pane) => pane.tabs.map((tab) => tab.editor));
    await Promise.all(
      editors.map(async (editor) => {
        await editor.settling;
        await editor.handle?.flush();
      }),
    );
    if (!editors.some((editor) => editor.handle?.dirty())) await exit(0);
  }

  /**
   * Back in the settings or the log, by the button or a swipe from the left edge: out of the log; from a
   * settings page to the list, from the list out of the settings.
   */
  protected back(): void {
    if (this.logShown()) this.tabs.closeTab();
    else if (this.settingsPage.page() === "") this.closeSettings();
    else this.settingsPage.page.set("");
  }

  /** Leaves the settings: their tab closes and the one before shows again. */
  private closeSettings(): void {
    this.tabs.closeTab();
  }

  /** A tab with something other than a note (image, base, book, graph, …): it has no history of its own. */
  private viewShown(): boolean {
    return this.tabs.showWorkspace() && this.tabs.activeTab().view() !== null;
  }

  /**
   * The editor and the reading view pad their own end by the height of the note bar; under any other
   * view (start screen, PDF, book) the shell keeps that room free. The settings and the log have no note bar.
   */
  protected noteShown(): boolean {
    return this.tabs.showWorkspace() && !this.viewShown() && this.doc.path() !== null;
  }
}
