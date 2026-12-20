import type { OnDestroy } from "@angular/core";
import { Component, computed, inject, signal } from "@angular/core";
import {
  HxButton,
  HxDrawer,
  HxList,
  HxListItem,
  HxListRow,
  HxListRowAction,
  HxTooltip,
} from "@gravionlabs/helix-ui";

import { SkillsService } from "../../core/skills/skills.service";
import { AppActionsService } from "../../core/shell/app-actions.service";
import { closeAllSaved, closeTabSaved } from "../../core/tabs/close-all-saved";
import type { Pane, Tab } from "../../core/tabs/tabs.service";
import { TabsService } from "../../core/tabs/tabs.service";
import { tabKind, tabTitle } from "../workspace/tab-title";
import { TabOverviewService } from "./tab-overview.service";

/** One row of the overview: a tab with the pane it is in. */
interface Row {
  readonly pane: Pane;
  readonly tab: Tab;
  readonly title: string;
  readonly kind: string;
  readonly current: boolean;
}

/**
 * The tab overview of the phone (#1667), like the tab switcher of a phone browser: a sheet from the
 * bottom with every open tab, its title and its type. A tap on a tab shows it and closes the sheet;
 * each tab has a close action, and *Close all* closes every tab once its text is saved. A tab whose
 * text cannot be written stays open and a message says so.
 */
@Component({
  selector: "app-tab-overview",
  imports: [HxButton, HxDrawer, HxList, HxListItem, HxListRow, HxListRowAction, HxTooltip],
  templateUrl: "./tab-overview.component.html",
  styleUrl: "./tab-overview.component.css",
})
export class TabOverviewComponent implements OnDestroy {
  protected readonly overview = inject(TabOverviewService);
  private readonly tabs = inject(TabsService);
  private readonly skills = inject(SkillsService);
  private readonly actions = inject(AppActionsService);

  /** Every tab of every pane, in their order; the shown one is current. */
  protected readonly rows = computed<Row[]>(() => {
    const shown = this.tabs.activeTab();
    const skills = this.skills.skills();
    return this.tabs.panes().flatMap((pane) =>
      pane.tabs.map((tab) => ({
        pane,
        tab,
        title: tabTitle(tab, skills),
        kind: tabKind(tab),
        current: tab === shown,
      })),
    );
  });

  /** Close all runs: its button shows that it is busy. */
  protected readonly closing = signal(false);

  ngOnDestroy(): void {
    // A layout without this sheet (a wider window) must not bring it back open later.
    this.overview.close();
  }

  protected show(row: Row): void {
    this.tabs.activate(row.pane.id, row.tab.id);
    this.overview.close();
  }

  protected closeLabel(row: Row): string {
    return $localize`:Accessible name of the close action of a tab in the tab overview@@tabOverview.close:Close ${row.title}:title:`;
  }

  protected async close(row: Row): Promise<void> {
    if (!(await closeTabSaved(this.tabs, row.pane.id, row.tab)))
      this.actions.showToast(
        $localize`:@@tabOverview.notSaved:The tab stays open: its text could not be saved.`,
      );
  }

  protected async closeAll(): Promise<void> {
    this.closing.set(true);
    try {
      const kept = await closeAllSaved(this.tabs);
      if (kept === 0) this.overview.close();
      else
        this.actions.showToast(
          $localize`:@@tabOverview.keptOpen:Tabs whose text could not be saved stay open: ${kept}:count:`,
        );
    } finally {
      this.closing.set(false);
    }
  }
}
