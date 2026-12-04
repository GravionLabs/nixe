import type { SettingsService } from "../settings/settings.service";
import type { TabsService } from "../tabs/tabs.service";
import type { Command } from "./command-registry";

/**
 * Zoom in, out and back. While a PDF tab is active they change only the zoom of that PDF, and
 * *Actual size* returns it to *Fit width*; else they change the zoom of the notes.
 */
export function zoomCommands(settings: SettingsService, tabs: TabsService): Command[] {
  return [
    {
      id: "zoom-in",
      group: "View",
      title: $localize`:@@command.zoom-in:Zoom in`,
      shortcut: "Mod+=",
      run: () => (tabs.activePdf() ?? settings).zoomIn(),
    },
    {
      id: "zoom-out",
      group: "View",
      title: $localize`:@@command.zoom-out:Zoom out`,
      shortcut: "Mod+-",
      run: () => (tabs.activePdf() ?? settings).zoomOut(),
    },
    {
      id: "zoom-reset",
      group: "View",
      title: $localize`:@@command.actual-size:Actual size`,
      shortcut: "Mod+0",
      run: () => {
        const pdf = tabs.activePdf();
        if (pdf) pdf.fitWidth();
        else settings.resetZoom();
      },
    },
  ];
}
