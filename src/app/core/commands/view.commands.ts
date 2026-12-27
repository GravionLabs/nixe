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
import { MindMapService } from "../mind-map/mind-map.service";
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
  const mindMaps = inject(MindMapService);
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
      title: $localize`:@@command.toggleSourceMode:Toggle source mode`,
      shortcut: "Mod+E",
      when: noteOpen,
      run: () => run(() => editor.toggleMode(tabs.activeTab().viewer?.topLine() ?? null)),
    },
    {
      id: "toggle-reading",
      group: "View",
      title: $localize`:@@command.toggleReadingView:Toggle reading view`,
      shortcut: "Mod+Alt+E",
      when: noteOpen,
      run: () => run(() => editor.toggleReading(tabs.activeTab().viewer?.topLine() ?? null)),
    },
    {
      id: "toggle-base-source",
      group: "View",
      title: $localize`:@@command.toggleYamlOfTheBase:Toggle YAML of the base`,
      when: () => tabs.activeTab().view() === "base",
      run: () => {
        const tab = tabs.activeTab();
        const path = tab.base();
        if (path) void run(() => tab.injector.get(BaseSourceService).toggle(path));
      },
    },
    {
      id: "new-note-in-base",
      group: "View",
      title: $localize`:@@command.newNoteInBase:New note in this base`,
      when: () => tabs.activeTab().view() === "base",
      run: () => tabs.activeTab().injector.get(BaseSourceService).requestNewNote(),
    },
    {
      id: "toggle-base-filters",
      group: "View",
      title: $localize`:@@command.toggleBaseFilters:Toggle filters of the base`,
      when: () =>
        tabs.activeTab().view() === "base" &&
        !tabs.activeTab().injector.get(BaseSourceService).editing(),
      run: () => tabs.activeTab().injector.get(BaseSourceService).requestFilterToggle(),
    },
    {
      id: "edit-base",
      group: "View",
      title: $localize`:@@command.editBase:Edit base`,
      when: () => tabs.activeTab().view() === "base",
      run: () => {
        const tab = tabs.activeTab();
        const path = tab.base();
        if (path) void run(() => tab.injector.get(BaseSourceService).showSource(path));
      },
    },
    {
      id: "save-mind-map",
      group: "View",
      title: $localize`:@@command.saveMindMapAsNote:Save mind map as note`,
      when: () => tabs.activeTab().view() === "mind-map",
      run: () => mindMaps.saveRequestsOf(tabs.activeTab()).update((n) => n + 1),
    },
    {
      id: "view-live",
      group: "View",
      title: $localize`:@@command.livePreview:Live preview`,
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
      title: $localize`:@@command.toggleBacklinksPanel:Toggle backlinks panel`,
      shortcut: "Mod+Shift+B",
      when: inVault,
      run: () => settings.togglePanelTab("links"),
    },
    {
      id: "toggle-related",
      group: "View",
      title: $localize`:@@command.toggleRelatedNotesPanel:Toggle related notes panel`,
      when: inVault,
      run: () => settings.togglePanelTab("related"),
    },
    {
      id: "toggle-outline",
      group: "View",
      title: $localize`:@@command.toggleOutlinePanel:Toggle outline panel`,
      shortcut: "Mod+Shift+L",
      when: outlineAvailable,
      run: () => {
        // On a PDF tab the panel shows the outline whatever tab is stored: hide it then.
        if (panelState.pdfActive() && panelState.showPanel() && panelState.panelTab() === "outline")
          settings.closePanel();
        else settings.togglePanelTab("outline");
      },
    },
    {
      id: "show-properties-panel",
      group: "View",
      title: $localize`:@@command.showPropertiesPanel:Show properties panel`,
      when: noteOpen,
      run: () => settings.showPanelTab("properties"),
    },
    {
      id: "toggle-properties",
      group: "View",
      title: $localize`:@@command.toggleProperties:Toggle properties`,
      when: noteOpen,
      run: () => settings.toggleProperties(),
    },
    {
      id: "toggle-line-numbers",
      group: "View",
      title: $localize`:@@command.toggleLineNumbers:Toggle line numbers`,
      run: () => settings.lineNumbers.update((v) => !v),
    },
    {
      id: "toggle-formatting-toolbox",
      group: "View",
      title: $localize`:@@command.toggleFormattingToolbox:Toggle formatting toolbox`,
      run: () => settings.formattingToolbox.update((v) => !v),
    },
    {
      id: "toggle-link-preview",
      group: "View",
      title: $localize`:@@command.linkPreviewAlwaysOnHoverOnlyWithCtrlHeld:Link preview: always on hover / only with ⌘/Ctrl held`,
      run: () => settings.linkPreview.update((m) => (m === "always" ? "modifier" : "always")),
    },
    {
      id: "toggle-math",
      group: "View",
      title: $localize`:@@command.toggleLatexMath:Toggle LaTeX math`,
      run: () => settings.math.update((v) => !v),
    },
    {
      id: "cycle-theme",
      group: "View",
      title: $localize`:@@command.cycleThemeSystemLightDark:Cycle theme (system, light, dark)`,
      run: () => settings.cycleTheme(),
    },
    ...zoomCommands(settings, tabs),
    ...epubHighlightCommands(tabs),
  ];
}
