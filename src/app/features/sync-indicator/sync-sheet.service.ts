import { Injectable, signal } from "@angular/core";

/** Whether the sync sheet of the phone layout is open (#1408). */
@Injectable({ providedIn: "root" })
export class SyncSheetService {
  readonly visible = signal(false);

  open(): void {
    this.visible.set(true);
  }

  close(): void {
    this.visible.set(false);
  }
}
