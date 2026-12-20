import { Component, inject, signal } from "@angular/core";
import { HxButton, HxDialog } from "@gravionlabs/helix-ui";

import { LicensesService } from "../../core/settings/licenses.service";

/** Written by `scripts/third-party-notices.mts` in `pnpm build`. */
export const NOTICES_URL = "third-party-notices.txt";

/** The third-party notices of the build. */
@Component({
  selector: "app-licenses-dialog",
  templateUrl: "./licenses-dialog.component.html",
  styles: `
    p,
    .notices {
      margin: 0;
    }

    .notices {
      font-size: var(--h-font-size-sm);
      white-space: pre-wrap;
      overflow-wrap: anywhere;
    }
  `,
  imports: [HxButton, HxDialog],
})
export class LicensesDialogComponent {
  protected readonly licenses = inject(LicensesService);
  protected readonly title = $localize`:@@licenses.title:Third-party licenses`;
  protected readonly closeLabel = $localize`:@@licenses.close:Close`;
  protected readonly loading = $localize`:@@licenses.loading:Loading…`;
  protected readonly missing = $localize`:@@licenses.missing:This build has no notices. A production build generates them.`;
  /** Undefined while loading; null when the build has none. */
  protected readonly notices = signal<string | null | undefined>(undefined);

  constructor() {
    void this.load();
  }

  private async load(): Promise<void> {
    try {
      const response = await fetch(NOTICES_URL);
      const text = await response.text();
      // The dev server answers a missing file with the app page.
      const found = response.ok && text.startsWith("Third-party notices");
      this.notices.set(found ? text : null);
    } catch {
      this.notices.set(null);
    }
  }

  protected close(): void {
    this.licenses.visible.set(false);
  }
}
