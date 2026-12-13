import { Component, computed, inject } from "@angular/core";
import { HxButton, HxTooltip } from "@gravionlabs/helix-ui";

import { ChangesService } from "../../core/git/changes.service";
import { SyncSheetService } from "./sync-sheet.service";
import { SyncStateService, syncStatusLabel } from "./sync-state.service";

/** The sync state as an icon in the top bar of the phone (#1408); a tap opens the sync sheet. */
@Component({
  selector: "app-sync-indicator",
  imports: [HxButton, HxTooltip],
  templateUrl: "./sync-indicator.component.html",
  styleUrl: "./sync-indicator.component.css",
})
export class SyncIndicatorComponent {
  protected readonly sync = inject(SyncStateService);
  protected readonly sheet = inject(SyncSheetService);

  protected readonly label = computed(() => {
    const state = this.sync.state();
    if (state === null) return "";
    return $localize`:Accessible name of the sync icon; the state is a text like "Up to date"@@syncIndicator.label:Sync: ${syncStatusLabel(state)}:state:`;
  });

  constructor() {
    // Created with the shell, not with the sheet: it forgets the last pull when it is created, so it
    // has to exist before the first sync.
    inject(ChangesService);
  }
}
