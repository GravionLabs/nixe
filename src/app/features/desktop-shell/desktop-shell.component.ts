import { Component, computed, inject, viewChildren } from "@angular/core";
import { HxPaletteButton } from "@gravionlabs/helix-app";
import {
  HxActivityBar,
  HxAppShell,
  type HxActivityBarItem,
} from "@gravionlabs/helix-app/workbench";

import { ariaShortcut, shortcutKeys } from "../../core/commands/command-registry";
import { PaletteService } from "../../core/commands/palette.service";
import { ShortcutService } from "../../core/commands/shortcut.service";
import { clampPanelWidth, overlaysNote } from "../../core/panel/panel-width";
import { SettingsService } from "../../core/settings/settings.service";
import { AppActionsService } from "../../core/shell/app-actions.service";
import { AppEventsService } from "../../core/shell/app-events.service";
import { PanelStateService } from "../../core/shell/panel-state.service";
import { ShellService } from "../../core/shell/shell.service";
import { DocumentService } from "../../core/file/document.service";
import { TabsService } from "../../core/tabs/tabs.service";
import { TerminalService } from "../../core/terminal/terminal.service";
import { NavIconDirective } from "../../nav-icon.directive";
import { BacklinksComponent } from "../backlinks/backlinks.component";
import { BasesViewComponent } from "../bases/bases-view.component";
import { BookmarksComponent } from "../bookmarks/bookmarks.component";
import { ConflictBarComponent } from "../conflict-bar/conflict-bar.component";
import { GitComponent } from "../git/git.component";
import { HistoryComponent } from "../history/history.component";
import { OutlineComponent } from "../outline/outline.component";
import { PanelResizerComponent } from "../panel-resizer/panel-resizer.component";
import { PropertiesPanelComponent } from "../properties/properties-panel.component";
import { RelatedComponent } from "../related/related.component";
import { ScriptResultComponent } from "../scripts/script-result.component";
import { ScriptsListComponent } from "../scripts/scripts-list.component";
import { SearchComponent } from "../search/search.component";
import { PluginViewComponent } from "../sidebar/plugin-view.component";
import { SidebarComponent } from "../sidebar/sidebar.component";
import { SkillsListComponent } from "../skills/skills-list.component";
import { StartComponent } from "../start/start.component";
import { StatusBarComponent } from "../status-bar/status-bar.component";
import { TagsComponent } from "../tags/tags.component";
import { TasksComponent } from "../tasks/tasks.component";
import { TerminalPanelComponent } from "../terminal/terminal-panel.component";
import { ToolbarComponent } from "../toolbar/toolbar.component";
import { WorkspaceComponent } from "../workspace/workspace.component";

/**
 * The desktop shell (#1403): `hx-app-shell` with the toolbar, the activity bar, the sidebar views, the
 * note, the right panel with its rail and the status bar. The phone gets `MobileShellComponent` instead.
 */
@Component({
  selector: "app-desktop-shell",
  imports: [
    HxActivityBar,
    HxAppShell,
    HxPaletteButton,
    NavIconDirective,
    BacklinksComponent,
    BasesViewComponent,
    BookmarksComponent,
    ConflictBarComponent,
    GitComponent,
    HistoryComponent,
    OutlineComponent,
    PanelResizerComponent,
    PluginViewComponent,
    PropertiesPanelComponent,
    RelatedComponent,
    ScriptResultComponent,
    ScriptsListComponent,
    SearchComponent,
    SidebarComponent,
    SkillsListComponent,
    StartComponent,
    StatusBarComponent,
    TagsComponent,
    TasksComponent,
    TerminalPanelComponent,
    ToolbarComponent,
    WorkspaceComponent,
  ],
  templateUrl: "./desktop-shell.component.html",
  styleUrl: "./desktop-shell.component.css",
})
export class DesktopShellComponent {
  protected readonly doc = inject(DocumentService);
  protected readonly settings = inject(SettingsService);
  protected readonly terminal = inject(TerminalService);
  protected readonly tabs = inject(TabsService);
  protected readonly shell = inject(ShellService);

  private readonly actions = inject(AppActionsService);
  private readonly events = inject(AppEventsService);
  private readonly panelState = inject(PanelStateService);
  private readonly palette = inject(PaletteService);
  private readonly shortcuts = inject(ShortcutService);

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

  protected readonly showPanel = this.panelState.showPanel;
  protected readonly showRail = this.panelState.showRail;
  protected readonly panelTab = this.panelState.panelTab;

  /** The shortcut of the command palette as the user set it. */
  private readonly paletteBinding = computed(
    () => this.shortcuts.bindings()["command-palette"] ?? "",
  );
  private readonly mac = this.shortcuts.platform === "mac";
  protected readonly paletteKeys = computed(() => shortcutKeys(this.paletteBinding(), this.mac));
  protected readonly paletteAria = computed(() => ariaShortcut(this.paletteBinding(), this.mac));
  protected readonly paletteLabel = $localize`:@@command.commandPalette:Command palette`;

  protected readonly savedText = $localize`:@@app.saved:Saved`;
  protected readonly panelLabel = $localize`:@@app.panel.label:Note panel`;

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

  /** The button at the bottom left opens the palette in command mode, as the command does. */
  protected openPalette(): void {
    this.palette.open(">");
  }

  /** A short notice; messages stack and go away by themselves. */
  protected showToast(message: string): void {
    this.actions.showToast(message);
  }

  /** An error stays until the user closes it. */
  protected showError(message: string): void {
    this.actions.showError(message);
  }
}
