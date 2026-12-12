import { Component, computed, inject } from "@angular/core";
import { HxButton, HxToolbar, HxTooltip } from "@gravionlabs/helix-ui";

import { DocumentService } from "../../core/file/document.service";
import { AppActionsService } from "../../core/shell/app-actions.service";
import { MobileDrawerService } from "../../core/shell/mobile-drawer.service";
import { TabsService } from "../../core/tabs/tabs.service";
import { TerminalService } from "../../core/terminal/terminal.service";
import { WorkspaceService } from "../../core/workspace/workspace.service";
import { ConflictBarComponent } from "../conflict-bar/conflict-bar.component";
import { MobileBarComponent } from "../mobile-bar/mobile-bar.component";
import { MobileDrawerComponent } from "../mobile-drawer/mobile-drawer.component";
import { StartComponent } from "../start/start.component";
import { TerminalPanelComponent } from "../terminal/terminal-panel.component";
import { breadcrumb } from "../toolbar/breadcrumb";
import { WorkspaceComponent } from "../workspace/workspace.component";

/**
 * The mobile shell (#1403): a top bar with the menu button and the note title, the note, the bottom bar
 * (`app-mobile-bar`) and the drawer (`app-mobile-drawer`). No status bar, activity bar, sidebar, right
 * panel or rail. Built from `hx-toolbar` and `hx-drawer` until Helix ships `hx-mobile-shell` without a
 * bottom bar (docs/STYLEGUIDE.md, deviations).
 */
@Component({
  selector: "app-mobile-shell",
  imports: [
    HxButton,
    HxToolbar,
    HxTooltip,
    ConflictBarComponent,
    MobileBarComponent,
    MobileDrawerComponent,
    StartComponent,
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
  private readonly workspace = inject(WorkspaceService);

  /** The name of the open note, the only thing the top bar shows besides the menu button. */
  protected readonly title = computed(
    () => breadcrumb(this.doc.path(), this.workspace.vaultRoot()).at(-1)?.label ?? "",
  );
}
