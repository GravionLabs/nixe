import { Injectable, signal } from "@angular/core";

/** The tab overview of the phone layout (#1667): opened by the tab count of the note bar. */
@Injectable({ providedIn: "root" })
export class TabOverviewService {
  readonly visible = signal(false);

  open(): void {
    this.visible.set(true);
  }

  close(): void {
    this.visible.set(false);
  }
}
