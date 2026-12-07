import { Injectable, computed, inject } from "@angular/core";

import type { PanelTab } from "../settings/settings.service";
import { SettingsService } from "../settings/settings.service";
import { ScriptsService } from "../scripts/scripts.service";
import { TabsService } from "../tabs/tabs.service";
import { DocumentService } from "../file/document.service";
import { WorkspaceService } from "../workspace/workspace.service";

/** Which panel tab is shown, and whether the panel and its rail show at all. */
@Injectable({ providedIn: "root" })
export class PanelStateService {
  private readonly doc = inject(DocumentService);
  private readonly workspace = inject(WorkspaceService);
  private readonly settings = inject(SettingsService);
  private readonly scripts = inject(ScriptsService);
  private readonly tabs = inject(TabsService);

  /** The Links tab needs a vault; outside one the panel only has the outline. */
  readonly linksAvailable = computed(() => this.workspace.vaultRoot() !== null);

  /** A PDF tab is active: the panel offers its outline only (#840). */
  readonly pdfActive = computed(() => this.tabs.activePdf() !== null);

  /** A note or a PDF is in front. */
  private readonly noteShown = computed(
    () => this.tabs.showWorkspace() && (this.doc.path() !== null || this.pdfActive()),
  );

  /** The panel belongs to the open note; the result of a script shows without one too. */
  readonly showPanel = computed(() => {
    if (!this.settings.panelOpen()) return false;
    if (this.panelTab() === "result") return true;
    return this.noteShown();
  });

  readonly panelTab = computed<PanelTab>(() => {
    let tab = this.settings.panelTab();
    // The other tabs are about a note.
    if (this.pdfActive())
      return tab === "result" && this.scripts.outcome() !== null ? tab : "outline";
    // The result tab is there only while there is a result.
    if (tab === "result" && this.scripts.outcome() === null) tab = "links";
    return tab === "properties" || (tab !== "outline" && this.linksAvailable()) ? tab : "outline";
  });

  /** The rail shows, with and without the panel, while it has a view to offer. */
  readonly showRail = computed(() => this.views().length > 0);

  /** The views of the right rail: what the panel offers for the active tab and vault. */
  readonly views = computed<PanelView[]>(() => {
    const views: PanelView[] = [];
    const note = this.noteShown();
    if (note)
      views.push({
        id: "outline",
        label: $localize`:@@app.panel.tab.outline:Outline`,
        icon: "outline",
      });
    if (note && !this.pdfActive()) {
      views.push({
        id: "properties",
        label: $localize`:@@app.panel.tab.properties:Properties`,
        icon: "properties",
      });
      if (this.linksAvailable()) {
        views.push(
          { id: "links", label: $localize`:@@app.panel.tab.links:Links`, icon: "link" },
          { id: "related", label: $localize`:@@app.panel.tab.related:Related`, icon: "related" },
        );
      }
    }
    if (this.scripts.outcome() !== null)
      views.push({
        id: "result",
        label: $localize`:@@app.panel.tab.result:Result`,
        icon: "result",
      });
    return views;
  });
}

/** One view of the right rail; `icon` names an icon template of the app. */
export interface PanelView {
  readonly id: PanelTab;
  readonly label: string;
  readonly icon: string;
}
