import { Component, DestroyRef, computed, inject } from "@angular/core";
import { HxSettingsRegistry } from "@gravionlabs/helix-app";
import { HxMobileShell } from "@gravionlabs/helix-app/frame";
import { HxButton, HxTooltip } from "@gravionlabs/helix-ui";

import { CommandRegistry } from "../../core/commands/command-registry";
import { DocumentService } from "../../core/file/document.service";
import { SettingsPageService } from "../../core/settings/settings-page.service";
import { AppActionsService } from "../../core/shell/app-actions.service";
import { MobileDrawerService } from "../../core/shell/mobile-drawer.service";
import { MobileShellService } from "../../core/shell/mobile-shell.service";
import { TabsService } from "../../core/tabs/tabs.service";
import { TerminalService } from "../../core/terminal/terminal.service";
import { WorkspaceService } from "../../core/workspace/workspace.service";
import { ConflictBarComponent } from "../conflict-bar/conflict-bar.component";
import { MobileDrawerComponent } from "../mobile-drawer/mobile-drawer.component";
import { NoteBarComponent } from "../note-bar/note-bar.component";
import { NoteSheetComponent } from "../note-sheet/note-sheet.component";
import { StartComponent } from "../start/start.component";
import { SyncIndicatorComponent } from "../sync-indicator/sync-indicator.component";
import { SyncSheetComponent } from "../sync-indicator/sync-sheet.component";
import { TerminalPanelComponent } from "../terminal/terminal-panel.component";
import { breadcrumb } from "../toolbar/breadcrumb";
import { WorkspaceComponent } from "../workspace/workspace.component";

/**
 * The mobile shell (#1403), built on `hx-mobile-shell` without its bottom bar (#1411): a top bar with the
 * menu button, the note title, the sync state of a Git vault (`app-sync-indicator`, its sheet `app-sync-sheet`,
 * #1408) and, in a vault, the camera of *Photo to inbox* (#1407), the note, the floating note bar
 * (`app-note-bar`, #1404) in the bottom slot, the drawer with `app-mobile-drawer` in it and the note sheet
 * (`app-note-sheet`, #1406). The settings are a full-screen page: the top bar then holds back and their title,
 * and the note bar is left out; their list has a large title, and a swipe from the left edge goes back like
 * the button (#1460). No status bar, activity bar, sidebar, right panel or rail.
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

  protected readonly inVault = computed(() => this.workspace.vaultRoot() !== null);

  /** The settings fill the screen, with back instead of the menu button (#1407). */
  protected readonly settingsShown = computed(
    () => this.tabs.showWorkspace() && this.tabs.activeTab().view() === "settings",
  );

  /** The settings on their list of pages: it has the large title (#1460). */
  protected readonly settingsList = computed(
    () => this.settingsShown() && this.settingsPage.page() === "",
  );

  /** The name of the open note; in the settings the title of the open page, on their list "Settings". */
  protected readonly title = computed(() => {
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
    inject(DestroyRef).onDestroy(() => shell.active.set(false));
  }

  /**
   * Back in the settings, by the button or a swipe from the left edge: from a page to the list, from the
   * list out of the settings.
   */
  protected back(): void {
    if (this.settingsPage.page() === "") this.closeSettings();
    else this.settingsPage.page.set("");
  }

  /** Leaves the settings: their tab closes and the one before shows again. */
  private closeSettings(): void {
    this.tabs.closeTab();
  }

  /**
   * The editor and the reading view pad their own end by the height of the note bar; under any other
   * view (start screen, PDF, book) the shell keeps that room free. The settings page has no note bar.
   */
  protected noteShown(): boolean {
    return (
      this.tabs.showWorkspace() && this.tabs.activeTab().view() === null && this.doc.path() !== null
    );
  }
}
