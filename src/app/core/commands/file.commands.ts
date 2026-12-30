import { inject } from "@angular/core";
import { detectPlatform, isMobileOs } from "../appearance/appearance-core";
import { newLinkCommand } from "../links/new-link.command";
import { PaletteService } from "./palette.service";
import { VaultOpsService } from "../workspace/vault-ops.service";
import { MoveToService } from "../workspace/move-to.service";
import { WorkspaceService } from "../workspace/workspace.service";
import { DocumentService } from "../file/document.service";
import { TabsService } from "../tabs/tabs.service";
import { EditorService } from "../editor/editor.service";
import { PhotoInboxService } from "../editor/photo-inbox.service";
import { DailyService } from "../daily/daily.service";
import { SettingsPageService } from "../settings/settings-page.service";
import { HxUpdateService } from "@gravionlabs/helix-app";
import { WorkspacesService } from "../workspace/workspaces.service";
import { CloneService } from "../git/clone.service";
import { NewVaultService } from "../workspace/new-vault.service";
import { VaultUndoService } from "../workspace/vault-undo.service";
import { VaultProfilesService } from "../workspace/vault-profiles.service";
import { LinkActionsService } from "../links/link-actions.service";
import { NewLinkService } from "../links/new-link.service";
import { AppActionsService } from "../shell/app-actions.service";
import { LinksViewService } from "../links/links-view.service";
import { linkCommands } from "../links/link.commands";
import { TREE_SORTS, TREE_SORT_LABELS } from "../workspace/tree-model";
import type { Command } from "./command-registry";

/** The commands about files, folders, workspaces, vault operations and export. */
export function fileCommands(): Command[] {
  const palette = inject(PaletteService);
  const ops = inject(VaultOpsService);
  const moveTo = inject(MoveToService);
  const workspace = inject(WorkspaceService);
  const doc = inject(DocumentService);
  const tabs = inject(TabsService);
  const editor = inject(EditorService);
  const photoInbox = inject(PhotoInboxService);
  const daily = inject(DailyService);
  const settingsPage = inject(SettingsPageService);
  const updater = inject(HxUpdateService);
  const workspaces = inject(WorkspacesService);
  const cloneVault = inject(CloneService);
  const newVault = inject(NewVaultService);
  const vaultProfiles = inject(VaultProfilesService);
  const vaultUndo = inject(VaultUndoService);
  const linkActions = inject(LinkActionsService);
  const newLink = inject(NewLinkService);
  const linksView = inject(LinksViewService);
  const actions = inject(AppActionsService);
  const run = (action: () => Promise<unknown>) => actions.run(action);
  const inVault = () => workspace.vaultRoot() !== null;
  const noteOpen = () => doc.path() !== null;
  /** iOS and Android have no folder picker: the commands that open one are not offered there. */
  const picksFolder = () => !isMobileOs();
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
      icon: "M14 3H6v18h12V7zM14 3v4h4M12 11v6M9 14h6",
      group: "File",
      title: $localize`:@@command.newNote:New note`,
      shortcut: "Mod+N",
      keys: ["Mod+N"],
      when: inVault,
      run: () => newNote(),
    },
    {
      id: "new-folder",
      icon: "M3 6h6l2 2h10v11H3zM12 11v5M9.5 13.5h5",
      group: "File",
      title: $localize`:@@command.newFolder:New folder`,
      when: inVault,
      run: () => run(async () => void (await ops.createFolder(workspace.root() as string))),
    },
    {
      id: "move-file-to",
      group: "File",
      title: $localize`:@@command.moveFileTo:Move file to…`,
      when: () => moveTo.rootOf(doc.path() ?? "") !== null,
      run: () => run(() => moveTo.choose(doc.path() as string)),
    },
    {
      id: "new-base",
      icon: "M4 5h16v14H4zM4 10h16M10 10v9",
      group: "File",
      title: $localize`:@@command.newBase:New base`,
      when: inVault,
      run: () => newBase(),
    },
    {
      id: "photo-to-inbox",
      icon: "M4 8h3l2-3h6l2 3h3v11H4zM12 10a3.5 3.5 0 1 0 0 7 3.5 3.5 0 0 0 0-7z",
      group: "File",
      title: $localize`:@@command.photoToInbox:Photo to inbox`,
      when: inVault,
      run: () => photoInbox.pick(),
    },
    {
      id: "scan-to-inbox",
      icon: "M5 3h10l4 4v14H5zM8 12h8M8 16h8M3 8V3h5M21 16v5h-5",
      group: "File",
      title: $localize`:@@command.scanDocument:Scan document`,
      // The document camera of VisionKit (#1399).
      when: () => inVault() && detectPlatform(navigator.userAgent) === "ios",
      run: () => photoInbox.scan(),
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
      icon: "M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8zM12 3v5M12 16v5M3 12h5M16 12h5",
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
      icon: "M4 5h16v15H4zM4 10h16M8 3v4M16 3v4M9 15h6",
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
      title: $localize`:@@command.openPreviousDailyNote:Open previous daily, weekly or monthly note`,
      when: inVault,
      run: () => run(() => daily.previous()),
    },
    {
      id: "daily-next",
      group: "File",
      title: $localize`:@@command.openNextDailyNote:Open next daily, weekly or monthly note`,
      when: inVault,
      run: () => run(() => daily.next()),
    },
    // Offered without a vault too: the message then says to open one.
    {
      id: "weekly-note",
      group: "File",
      title: $localize`:@@command.openThisWeeksNote:Open this week's note`,
      run: () => run(() => daily.openPeriod("week")),
    },
    {
      id: "monthly-note",
      group: "File",
      title: $localize`:@@command.openThisMonthsNote:Open this month's note`,
      run: () => run(() => daily.openPeriod("month")),
    },
    {
      id: "weekly-of-note",
      group: "File",
      title: $localize`:@@command.openTheWeekOfThisNote:Open the week of this note`,
      when: inVault,
      run: () => run(() => daily.openWeekOfNote()),
    },
    {
      id: "monthly-of-note",
      group: "File",
      title: $localize`:@@command.openTheMonthOfThisNote:Open the month of this note`,
      when: inVault,
      run: () => run(() => daily.openMonthOfNote()),
    },
    {
      id: "insert-template",
      icon: "M6 3h8l4 4v14H6zM14 3v4h4M12 11v6M9 14h6",
      group: "File",
      title: $localize`:@@command.insertTemplate:Insert template`,
      when: () => noteOpen() && editor.editing(),
      run: () => run(() => palette.openTemplates()),
    },
    {
      id: "undo-vault-operation",
      icon: "M9 14L4 9l5-5M4 9h10a6 6 0 0 1 0 12h-3",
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
      when: picksFolder,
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
      when: () => picksFolder() && workspace.root() !== null,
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
      when: picksFolder,
      run: () => void newVault.open(),
    },
    {
      id: "vault-profiles",
      group: "File",
      title: $localize`:@@command.vaultProfiles:Vault profiles…`,
      run: () => vaultProfiles.open(),
    },
    {
      id: "save-vault-as-profile",
      group: "File",
      title: $localize`:@@command.saveVaultAsProfile:Save vault as profile…`,
      // On iOS and Android the profiles are only listed.
      when: () => inVault() && !isMobileOs(),
      run: () => vaultProfiles.openSave(),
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
      icon: "M8 7l-5 5 5 5M16 7l5 5-5 5M14 5l-4 14",
      group: "Export",
      title: $localize`:@@command.exportAsHtml:Export as HTML`,
      when: noteOpen,
      run: () => actions.exportNote("html"),
    },
    {
      id: "export-site",
      group: "Export",
      title: $localize`:@@command.exportFolderAsSite:Export folder as site`,
      when: () => picksFolder() && inVault(),
      run: () => actions.exportSite(),
    },
    {
      id: "export-pdf",
      icon: "M14 3H6v18h12V7zM14 3v4h4M12 11v6M9 14l3 3 3-3",
      group: "Export",
      title: $localize`:@@command.exportAsPdf:Export as PDF`,
      when: noteOpen,
      run: () => actions.exportNote("pdf"),
    },
    {
      id: "print",
      icon: "M7 8V3h10v5M7 17H4V8h16v9h-3M7 14h10v7H7z",
      group: "Export",
      title: $localize`:@@command.print:Print`,
      shortcut: "Mod+Alt+P",
      keys: ["Mod+Alt+P"],
      when: noteOpen,
      run: () => actions.exportNote("print"),
    },
  ];
}
