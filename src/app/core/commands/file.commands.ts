import { inject } from "@angular/core";
import { newLinkCommand } from "../../features/links/new-link.command";
import { PaletteService } from "./palette.service";
import { VaultOpsService } from "../workspace/vault-ops.service";
import { WorkspaceService } from "../workspace/workspace.service";
import { DocumentService } from "../file/document.service";
import { TabsService } from "../tabs/tabs.service";
import { EditorService } from "../editor/editor.service";
import { DailyService } from "../daily/daily.service";
import { SettingsPageService } from "../settings/settings-page.service";
import { HxUpdateService } from "@gravionlabs/helix-desktop/tauri";
import { WorkspacesService } from "../workspace/workspaces.service";
import { CloneService } from "../git/clone.service";
import { NewVaultService } from "../workspace/new-vault.service";
import { VaultUndoService } from "../workspace/vault-undo.service";
import { LinkActionsService } from "../../features/links/link-actions.service";
import { NewLinkService } from "../links/new-link.service";
import { AppActionsService } from "../shell/app-actions.service";
import { LinksViewService } from "../../features/links/links-view.service";
import { linkCommands } from "../../features/links/link.commands";
import { TREE_SORTS, TREE_SORT_LABELS } from "../workspace/tree-model";
import type { Command } from "./command-registry";

/** The commands about files, folders, workspaces, vault operations and export. */
export function fileCommands(): Command[] {
  const palette = inject(PaletteService);
  const ops = inject(VaultOpsService);
  const workspace = inject(WorkspaceService);
  const doc = inject(DocumentService);
  const tabs = inject(TabsService);
  const editor = inject(EditorService);
  const daily = inject(DailyService);
  const settingsPage = inject(SettingsPageService);
  const updater = inject(HxUpdateService);
  const workspaces = inject(WorkspacesService);
  const cloneVault = inject(CloneService);
  const newVault = inject(NewVaultService);
  const vaultUndo = inject(VaultUndoService);
  const linkActions = inject(LinkActionsService);
  const newLink = inject(NewLinkService);
  const linksView = inject(LinksViewService);
  const actions = inject(AppActionsService);
  const run = (action: () => Promise<unknown>) => actions.run(action);
  const inVault = () => workspace.vaultRoot() !== null;
  const noteOpen = () => doc.path() !== null;
  /** A new note in the new-note folder of the vault, opened in the editor. */
  function newNote(): void {
    if (workspace.vaultRoot() === null) return;
    void run(async () => {
      await ops.createNote();
      if (!editor.editing()) await editor.toggle(null);
    });
  }

  /** A new base in the new-note folder of the vault, opened in its tab (#669). */
  function newBase(): void {
    if (workspace.vaultRoot() === null) return;
    void run(async () => void tabs.openNewBase(await ops.createBase()));
  }

  return [
    {
      id: "new-note",
      group: "File",
      title: $localize`:@@command.newNote:New note`,
      shortcut: "Mod+N",
      keys: ["Mod+N"],
      when: inVault,
      run: () => newNote(),
    },
    {
      id: "new-folder",
      group: "File",
      title: $localize`:@@command.newFolder:New folder`,
      when: inVault,
      run: () => run(async () => void (await ops.createFolder(workspace.root() as string))),
    },
    {
      id: "new-base",
      group: "File",
      title: $localize`:@@command.newBase:New base`,
      when: inVault,
      run: () => newBase(),
    },
    newLinkCommand(newLink, linksView, inVault),
    ...linkCommands(linkActions),
    ...TREE_SORTS.map((sort) => ({
      id: `sort-file-tree-${sort}`,
      group: "File" as const,
      title: $localize`:@@command.sortFileTree:Sort file tree: ${TREE_SORT_LABELS[sort]}:order:`,
      when: inVault,
      run: () => run(() => workspace.setSort(sort)),
    })),
    {
      id: "reveal-active-note",
      group: "File",
      title: $localize`:@@command.revealTheActiveNoteInTheFileTree:Reveal the active note in the file tree`,
      when: noteOpen,
      run: () => run(() => workspace.revealActive()),
    },
    {
      id: "collapse-all-folders",
      group: "File",
      title: $localize`:@@command.collapseAllFoldersInTheFileTree:Collapse all folders in the file tree`,
      when: inVault,
      run: () => workspace.collapseAll(),
    },
    {
      id: "toggle-show-all-files",
      group: "File",
      title: $localize`:@@command.toggleShowAllFilesInTheFileTree:Toggle show all files in the file tree`,
      when: inVault,
      run: () => run(() => workspace.toggleShowAll()),
    },
    {
      id: "reload-file-tree",
      group: "File",
      title: $localize`:@@command.reloadFileTree:Reload file tree`,
      when: inVault,
      run: () => run(() => workspace.reloadTree()),
    },
    {
      id: "daily-note",
      group: "File",
      title: $localize`:@@command.openTodaySDailyNote:Open today's daily note`,
      shortcut: "Mod+Shift+D",
      keys: ["Mod+Shift+D"],
      when: inVault,
      run: () => run(() => daily.openToday()),
    },
    {
      id: "daily-previous",
      group: "File",
      title: $localize`:@@command.openPreviousDailyNote:Open previous daily note`,
      when: inVault,
      run: () => run(() => daily.previous()),
    },
    {
      id: "daily-next",
      group: "File",
      title: $localize`:@@command.openNextDailyNote:Open next daily note`,
      when: inVault,
      run: () => run(() => daily.next()),
    },
    {
      id: "insert-template",
      group: "File",
      title: $localize`:@@command.insertTemplate:Insert template`,
      when: () => noteOpen() && editor.editing(),
      run: () => run(() => palette.openTemplates()),
    },
    {
      id: "undo-vault-operation",
      group: "Edit",
      title: $localize`:@@command.undoLastVaultOperation:Undo last vault operation`,
      when: inVault,
      run: () => void vaultUndo.undo(),
    },
    {
      id: "open-settings",
      group: "File",
      title: $localize`:@@command.openSettings:Open settings`,
      shortcut: "Mod+,",
      keys: ["Mod+,"],
      run: () =>
        run(async () => {
          tabs.openView("settings");
          await settingsPage.open();
        }),
    },
    {
      id: "open-file",
      group: "File",
      title: $localize`:@@command.openFile:Open file`,
      shortcut: "Mod+Shift+P",
      run: () => run(() => doc.openWithDialog()),
    },
    {
      id: "open-folder",
      group: "File",
      title: $localize`:@@command.openFolder:Open folder`,
      shortcut: "Mod+Shift+O",
      run: () => run(() => workspace.openFolderWithDialog()),
    },
    {
      id: "check-updates",
      group: "File",
      title: $localize`:@@command.checkForUpdates:Check for updates…`,
      run: () => updater.check({ manual: true }),
    },
    {
      id: "add-folder-to-workspace",
      group: "File",
      title: $localize`:@@command.addFolderToWorkspace:Add folder to workspace…`,
      when: () => workspace.root() !== null,
      run: () => run(() => workspaces.addFolderWithDialog()),
    },
    {
      id: "save-workspace",
      group: "File",
      title: $localize`:@@command.saveWorkspace:Save workspace`,
      when: () => workspaces.current() !== null,
      run: () => run(() => workspaces.save()),
    },
    {
      id: "open-recent",
      group: "File",
      title: $localize`:@@command.openRecentVault:Open recent vault…`,
      run: () => palette.open("~"),
    },
    {
      id: "new-vault",
      group: "File",
      title: $localize`:@@command.newVault:New vault…`,
      run: () => void newVault.open(),
    },
    {
      id: "clone-vault",
      group: "File",
      title: $localize`:@@command.cloneVault:Clone vault…`,
      run: () => cloneVault.open(),
    },
    {
      id: "reload",
      group: "File",
      title: $localize`:@@command.reload:Reload`,
      shortcut: "Mod+R",
      run: () =>
        run(async () => {
          await doc.reload();
          await workspace.refresh();
        }),
    },
    {
      id: "vault-health",
      group: "Vault",
      title: $localize`:@@command.vaultHealth:Vault health`,
      when: inVault,
      run: () => run(async () => void tabs.openView("health")),
    },
    {
      id: "edit-vault-config",
      group: "Vault",
      title: $localize`:@@command.editVaultConfig:Edit vault configuration…`,
      when: inVault,
      run: () => run(async () => void tabs.openView("config")),
    },
    {
      id: "export-html",
      group: "Export",
      title: $localize`:@@command.exportAsHtml:Export as HTML`,
      when: noteOpen,
      run: () => actions.exportNote("html"),
    },
    {
      id: "export-site",
      group: "Export",
      title: $localize`:@@command.exportFolderAsSite:Export folder as site`,
      when: inVault,
      run: () => actions.exportSite(),
    },
    {
      id: "export-pdf",
      group: "Export",
      title: $localize`:@@command.exportAsPdf:Export as PDF`,
      when: noteOpen,
      run: () => actions.exportNote("pdf"),
    },
    {
      id: "print",
      group: "Export",
      title: $localize`:@@command.print:Print`,
      shortcut: "Mod+Alt+P",
      keys: ["Mod+Alt+P"],
      when: noteOpen,
      run: () => actions.exportNote("print"),
    },
  ];
}
