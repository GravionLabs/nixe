import { Injector, inject } from "@angular/core";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { PaletteService } from "./palette.service";
import { EpubTabsService } from "../epub/epub-tabs.service";
import { DocumentService } from "../file/document.service";
import { PdfTabsService } from "../pdf/pdf-tabs.service";
import { TabsService } from "../tabs/tabs.service";
import { reopenClosedTab } from "../tabs/reopen-tab";
import { WorkspaceService } from "../workspace/workspace.service";
import { SettingsService } from "../settings/settings.service";
import { LogActionsService } from "../log/log-actions.service";
import { ReleaseNotesService } from "../updater/release-notes.service";
import { detectPlatform } from "../appearance/appearance-core";
import { isMobileLayout } from "../shell/mobile-layout";
import { AppActionsService } from "../shell/app-actions.service";
import type { Command } from "./command-registry";

/** The commands about tabs, panes, the command palette and the log. */
export function windowCommands(): Command[] {
  const palette = inject(PaletteService);
  const doc = inject(DocumentService);
  const tabs = inject(TabsService);
  const settings = inject(SettingsService);
  const logActions = inject(LogActionsService);
  const releaseNotes = inject(ReleaseNotesService);
  const actions = inject(AppActionsService);
  const injector = inject(Injector);
  const run = (action: () => Promise<unknown>) => actions.run(action);
  const noteOpen = () => doc.path() !== null;
  /** The phone shows one note at a time (#1409): no command splits or acts on a split there. */
  const phone = () => isMobileLayout(window.innerWidth, detectPlatform(navigator.userAgent));
  /** Closes the shown tab; the window closes when there is only an empty tab left. */
  function closeTab(): void {
    if (tabs.closeTab()) return;
    void getCurrentWindow()
      .close()
      .catch(() => undefined);
  }

  return [
    {
      id: "command-palette",
      group: "Navigate",
      title: $localize`:@@command.commandPalette:Command palette`,
      shortcut: "Mod+P",
      keys: ["Mod+P"],
      run: () => palette.open(">"),
    },
    {
      id: "new-tab",
      group: "File",
      title: $localize`:@@command.newTab:New tab`,
      shortcut: "Mod+T",
      run: () => run(async () => void tabs.newTab()),
    },
    {
      id: "keep-tab-open",
      group: "File",
      title: $localize`:@@command.keepTabOpen:Keep tab open`,
      shortcut: "Mod+Alt+K",
      keys: ["Mod+Alt+K"],
      when: () => settings.previewTabs() && tabs.isPreview(tabs.activeTab()),
      run: () => tabs.keepOpen(),
    },
    {
      id: "close-tab",
      group: "File",
      title: $localize`:@@command.closeTab:Close tab`,
      shortcut: "Mod+W",
      run: () => closeTab(),
    },
    {
      id: "reopen-closed-tab",
      group: "File",
      title: $localize`:@@command.reopenClosedTab:Reopen closed tab`,
      shortcut: "Mod+Shift+T",
      when: () => tabs.closed.any(),
      run: () =>
        run(() =>
          reopenClosedTab(
            tabs,
            { epub: injector.get(EpubTabsService), pdf: injector.get(PdfTabsService) },
            () => injector.get(WorkspaceService).vaultRoot(),
          ),
        ),
    },
    {
      id: "close-other-tabs",
      group: "File",
      title: $localize`:@@command.closeOtherTabs:Close other tabs`,
      when: () => tabs.canClose("others"),
      run: () => void tabs.closeOthers(),
    },
    {
      id: "close-tabs-right",
      group: "File",
      title: $localize`:@@command.closeTabsToTheRight:Close tabs to the right`,
      when: () => tabs.canClose("right"),
      run: () => void tabs.closeToTheRight(),
    },
    {
      id: "close-all-tabs",
      group: "File",
      title: $localize`:@@command.closeAllTabs:Close all tabs`,
      when: () => tabs.canClose("all"),
      run: () => void tabs.closeAll(),
    },
    {
      id: "next-tab",
      group: "Navigate",
      title: $localize`:@@command.nextTab:Next tab`,
      shortcut: "Ctrl+Tab",
      keys: ["Ctrl+Tab"],
      run: () => tabs.cycle(1),
    },
    {
      id: "previous-tab",
      group: "Navigate",
      title: $localize`:@@command.previousTab:Previous tab`,
      shortcut: "Ctrl+Shift+Tab",
      keys: ["Ctrl+Shift+Tab"],
      run: () => tabs.cycle(-1),
    },
    {
      id: "split-right",
      icon: "M4 5h16v14H4zM12 5v14",
      group: "Navigate",
      title: $localize`:@@command.splitTabToTheRight:Split tab to the right`,
      when: () => !phone() && noteOpen(),
      run: () => run(() => tabs.splitRight()),
    },
    {
      id: "unsplit",
      group: "Navigate",
      title: $localize`:@@command.mergeTheSplitPanes:Merge the split panes`,
      when: () => !phone() && tabs.split(),
      run: () => tabs.unsplit(),
    },
    {
      id: "focus-other-pane",
      group: "Navigate",
      title: $localize`:@@command.focusTheOtherPane:Focus the other pane`,
      when: () => !phone() && tabs.split(),
      run: () => tabs.focusNextPane(),
    },
    {
      id: "show-log",
      group: "Other",
      title: $localize`:@@command.showLog:Show log`,
      run: () => logActions.show(),
    },
    {
      id: "copy-log",
      group: "Other",
      title: $localize`:@@command.copyLog:Copy log`,
      run: () => logActions.copy(),
    },
    {
      id: "reveal-log-folder",
      group: "Other",
      title: $localize`:@@command.revealLogFolder:Reveal log folder`,
      // No file manager of a phone opens the storage of the app (#2013).
      when: () => !phone(),
      run: () => logActions.reveal(),
    },
    {
      id: "show-release-notes",
      group: "Other",
      title: $localize`:@@command.showReleaseNotes:Show release notes`,
      detail: $localize`:@@command.showReleaseNotes.detail:From GitHub`,
      run: () => releaseNotes.show(),
    },
  ];
}
