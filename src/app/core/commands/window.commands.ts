import { inject } from "@angular/core";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { PaletteService } from "./palette.service";
import { DocumentService } from "../file/document.service";
import { TabsService } from "../tabs/tabs.service";
import { SettingsService } from "../settings/settings.service";
import { LogActionsService } from "../log/log-actions.service";
import { AppActionsService } from "../shell/app-actions.service";
import type { Command } from "./command-registry";

/** The commands about tabs, panes, the command palette and the log. */
export function windowCommands(): Command[] {
  const palette = inject(PaletteService);
  const doc = inject(DocumentService);
  const tabs = inject(TabsService);
  const settings = inject(SettingsService);
  const logActions = inject(LogActionsService);
  const actions = inject(AppActionsService);
  const run = (action: () => Promise<unknown>) => actions.run(action);
  const noteOpen = () => doc.path() !== null;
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
      title: $localize`:@@command.command-palette:Command palette`,
      shortcut: "Mod+P",
      keys: ["Mod+P"],
      run: () => palette.open(">"),
    },
    {
      id: "new-tab",
      group: "File",
      title: $localize`:@@command.new-tab:New tab`,
      shortcut: "Mod+T",
      run: () => run(async () => void tabs.newTab()),
    },
    {
      id: "keep-tab-open",
      group: "File",
      title: $localize`:@@command.keep-tab-open:Keep tab open`,
      shortcut: "Mod+Alt+K",
      keys: ["Mod+Alt+K"],
      when: () => settings.previewTabs() && tabs.isPreview(tabs.activeTab()),
      run: () => tabs.keepOpen(),
    },
    {
      id: "close-tab",
      group: "File",
      title: $localize`:@@command.close-tab:Close tab`,
      shortcut: "Mod+W",
      run: () => closeTab(),
    },
    {
      id: "close-other-tabs",
      group: "File",
      title: $localize`:@@command.close-other-tabs:Close other tabs`,
      when: () => tabs.canClose("others"),
      run: () => void tabs.closeOthers(),
    },
    {
      id: "close-tabs-right",
      group: "File",
      title: $localize`:@@command.close-tabs-to-the-right:Close tabs to the right`,
      when: () => tabs.canClose("right"),
      run: () => void tabs.closeToTheRight(),
    },
    {
      id: "close-all-tabs",
      group: "File",
      title: $localize`:@@command.close-all-tabs:Close all tabs`,
      when: () => tabs.canClose("all"),
      run: () => void tabs.closeAll(),
    },
    {
      id: "next-tab",
      group: "Navigate",
      title: $localize`:@@command.next-tab:Next tab`,
      shortcut: "Ctrl+Tab",
      keys: ["Ctrl+Tab"],
      run: () => tabs.cycle(1),
    },
    {
      id: "previous-tab",
      group: "Navigate",
      title: $localize`:@@command.previous-tab:Previous tab`,
      shortcut: "Ctrl+Shift+Tab",
      keys: ["Ctrl+Shift+Tab"],
      run: () => tabs.cycle(-1),
    },
    {
      id: "split-right",
      group: "Navigate",
      title: $localize`:@@command.split-tab-to-the-right:Split tab to the right`,
      when: noteOpen,
      run: () => run(() => tabs.splitRight()),
    },
    {
      id: "unsplit",
      group: "Navigate",
      title: $localize`:@@command.merge-the-split-panes:Merge the split panes`,
      when: () => tabs.split(),
      run: () => tabs.unsplit(),
    },
    {
      id: "focus-other-pane",
      group: "Navigate",
      title: $localize`:@@command.focus-the-other-pane:Focus the other pane`,
      when: () => tabs.split(),
      run: () => tabs.focusNextPane(),
    },
    {
      id: "show-log",
      group: "Other",
      title: $localize`:@@command.show-log:Show log`,
      run: () => logActions.show(),
    },
    {
      id: "copy-log",
      group: "Other",
      title: $localize`:@@command.copy-log:Copy log`,
      run: () => logActions.copy(),
    },
    {
      id: "reveal-log-folder",
      group: "Other",
      title: $localize`:@@command.reveal-log-folder:Reveal log folder`,
      run: () => logActions.reveal(),
    },
  ];
}
