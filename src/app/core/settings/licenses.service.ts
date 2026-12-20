import { Injectable, signal } from "@angular/core";

/** The dialog with the third-party notices (#1662), opened by Settings → About → Licenses. */
@Injectable({ providedIn: "root" })
export class LicensesService {
  readonly visible = signal(false);
}
