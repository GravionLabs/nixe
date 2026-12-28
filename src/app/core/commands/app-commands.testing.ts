import { TestBed } from "@angular/core/testing";
import { GraphService } from "../graph/graph.service";
import { LinkActionsService } from "../links/link-actions.service";
import { LinksViewService } from "../links/links-view.service";
import { BookmarksService } from "../bookmarks/bookmarks.service";
import { SavedSearchesService } from "../index/saved-searches.service";
import { SavedSearchCommandsService } from "../index/saved-search-commands.service";
import { ComposerService } from "../composer/composer.service";
import { DailyService } from "../daily/daily.service";
import { EditorService } from "../editor/editor.service";
import { DocumentService } from "../file/document.service";
import { CloneService } from "../git/clone.service";
import { NewVaultService } from "../workspace/new-vault.service";
import { GitService } from "../git/git.service";
import { NewLinkService } from "../links/new-link.service";
import { LogActionsService } from "../log/log-actions.service";
import { AppActionsService } from "../shell/app-actions.service";
import { PanelStateService } from "../shell/panel-state.service";
import { ShellService } from "../shell/shell.service";
import { SettingsPageService } from "../settings/settings-page.service";
import { SettingsService } from "../settings/settings.service";
import { TabsService } from "../tabs/tabs.service";
import { VaultOpsService } from "../workspace/vault-ops.service";
import { VaultUndoService } from "../workspace/vault-undo.service";
import { WorkspaceService } from "../workspace/workspace.service";
import { WorkspacesService } from "../workspace/workspaces.service";
import { HxUpdateService } from "@gravionlabs/helix-app";
import { PaletteService } from "./palette.service";

const STUBBED = [
  GraphService,
  LinkActionsService,
  LinksViewService,
  BookmarksService,
  SavedSearchesService,
  SavedSearchCommandsService,
  ComposerService,
  DailyService,
  EditorService,
  DocumentService,
  CloneService,
  NewVaultService,
  GitService,
  NewLinkService,
  LogActionsService,
  AppActionsService,
  PanelStateService,
  ShellService,
  SettingsPageService,
  SettingsService,
  TabsService,
  VaultOpsService,
  VaultUndoService,
  WorkspaceService,
  WorkspacesService,
  HxUpdateService,
  PaletteService,
];

/**
 * Sets up `TestBed` for the command sets of the app (`fileCommands`, `windowCommands`, …): they only
 * capture their services, so every one is an empty stub.
 */
export function provideCommandStubs(): void {
  TestBed.configureTestingModule({
    providers: STUBBED.map((token) => ({ provide: token, useValue: {} })),
  });
  // The terminal service watches its setting from the start.
  TestBed.overrideProvider(SettingsService, { useValue: { terminalEnabled: () => false } });
}
