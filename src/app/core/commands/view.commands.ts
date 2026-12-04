import { inject } from "@angular/core";
import { BaseSourceService } from "../editor/base-source.service";
import type { ViewMode } from "../settings/settings-core";
import { WorkspaceService } from "../workspace/workspace.service";
import { DocumentService } from "../file/document.service";
import { TabsService } from "../tabs/tabs.service";
import { EditorService } from "../editor/editor.service";
import { SettingsService } from "../settings/settings.service";
import { AppActionsService } from "../shell/app-actions.service";
import { PanelStateService } from "../shell/panel-state.service";
import { zoomCommands } from "./zoom.commands";
import { epubHighlightCommands } from "../highlights/epub-highlight.commands";
import type { Command } from "./command-registry";

/** The commands about view modes, panels, theme and zoom. */
export function viewCommands(): Command[] {
  const workspace = inject(WorkspaceService);
  const doc = inject(DocumentService);
  const tabs = inject(TabsService);
  const editor = inject(EditorService);
  const settings = inject(SettingsService);
  const actions = inject(AppActionsService);
  const panelState = inject(PanelStateService);
  const run = (action: () => Promise<unknown>) => actions.run(action);
  const inVault = () => workspace.vaultRoot() !== null;
  const noteOpen = () => doc.path() !== null;
  const outlineAvailable = () => noteOpen() || panelState.pdfActive();
  /** Switches the active tab to a view mode (the toolbar control, the View menu, the palette). */
  function setViewMode(mode: ViewMode): void {
    void run(() => editor.setMode(mode, tabs.activeTab().viewer?.topLine() ?? null));
  }

  return [
    {
      id: "toggle-editor",
      group: "View",
      title: $localize`:@@command.toggle-source-mode:Toggle source mode`,
      shortcut: "Mod+E",
      when: noteOpen,
      run: () => run(() => editor.toggleMode(tabs.activeTab().viewer?.topLine() ?? null)),
    },
    {
      id: "toggle-reading",
      group: "View",
      title: $localize`:@@command.toggle-reading-view:Toggle reading view`,
      shortcut: "Mod+Alt+E",
      when: noteOpen,
      run: () => run(() => editor.toggleReading(tabs.activeTab().viewer?.topLine() ?? null)),
    },
    {
      id: "toggle-base-source",
      group: "View",
      title: $localize`:@@command.toggle-yaml-of-the-base:Toggle YAML of the base`,
      when: () => tabs.activeTab().view() === "base",
      run: () => {
        const tab = tabs.activeTab();
        const path = tab.base();
        if (path) void run(() => tab.injector.get(BaseSourceService).toggle(path));
      },
    },
    {
      id: "edit-base",
      group: "View",
      title: $localize`:@@command.edit-base:Edit base`,
      when: () => tabs.activeTab().view() === "base",
      run: () => {
        const tab = tabs.activeTab();
        const path = tab.base();
        if (path) void run(() => tab.injector.get(BaseSourceService).showSource(path));
      },
    },
    {
      id: "view-live",
      group: "View",
      title: $localize`:@@command.live-preview:Live preview`,
      when: noteOpen,
      run: () => setViewMode("live"),
    },
    {
      id: "view-source",
      group: "View",
      title: $localize`:@@command.source:Source`,
      when: noteOpen,
      run: () => setViewMode("source"),
    },
    {
      id: "view-reading",
      group: "View",
      title: $localize`:@@command.reading:Reading`,
      when: noteOpen,
      run: () => setViewMode("reading"),
    },
    {
      id: "toggle-backlinks",
      group: "View",
      title: $localize`:@@command.toggle-backlinks-panel:Toggle backlinks panel`,
      shortcut: "Mod+Shift+B",
      when: inVault,
      run: () => settings.togglePanelTab("links"),
    },
    {
      id: "toggle-related",
      group: "View",
      title: $localize`:@@command.toggle-related-notes-panel:Toggle related notes panel`,
      when: inVault,
      run: () => settings.togglePanelTab("related"),
    },
    {
      id: "toggle-outline",
      group: "View",
      title: $localize`:@@command.toggle-outline-panel:Toggle outline panel`,
      shortcut: "Mod+Shift+L",
      when: outlineAvailable,
      run: () => {
        // On a PDF tab the panel shows the outline whatever tab is stored: hide it then.
        if (
          panelState.pdfActive() &&
          panelState.showPanel() &&
          panelState.panelTab() === "outline"
        ) {
          settings.outlineVisible.set(false);
          settings.backlinksVisible.set(false);
        } else settings.togglePanelTab("outline");
      },
    },
    {
      id: "show-properties-panel",
      group: "View",
      title: $localize`:@@command.show-properties-panel:Show properties panel`,
      when: noteOpen,
      run: () => settings.showPanelTab("properties"),
    },
    {
      id: "toggle-properties",
      group: "View",
      title: $localize`:@@command.toggle-properties:Toggle properties`,
      shortcut: "Mod+Alt+P",
      when: noteOpen,
      run: () => settings.toggleProperties(),
    },
    {
      id: "toggle-link-preview",
      group: "View",
      title: $localize`:@@command.link-preview-always-on-hover-only-with-ctrl-held:Link preview: always on hover / only with ⌘/Ctrl held`,
      run: () => settings.linkPreview.update((m) => (m === "always" ? "modifier" : "always")),
    },
    {
      id: "toggle-math",
      group: "View",
      title: $localize`:@@command.toggle-latex-math:Toggle LaTeX math`,
      run: () => settings.math.update((v) => !v),
    },
    {
      id: "cycle-theme",
      group: "View",
      title: $localize`:@@command.cycle-theme-system-light-dark:Cycle theme (system, light, dark)`,
      run: () => settings.cycleTheme(),
    },
    ...zoomCommands(settings, tabs),
    ...epubHighlightCommands(tabs),
  ];
}
