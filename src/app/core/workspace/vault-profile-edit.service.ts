import { Injectable, inject } from "@angular/core";

import { VaultProfileDraft } from "./vault-profile-draft";
import { VaultProfilesService } from "./vault-profiles.service";

/**
 * The drafts of the manifests of own profiles (#1243), one per profile, so switching or closing a
 * tab loses nothing. A save raises the revision of the profiles: an open list reads again.
 */
@Injectable({ providedIn: "root" })
export class VaultProfileEditService {
  private readonly profiles = inject(VaultProfilesService);
  private readonly drafts = new Map<string, VaultProfileDraft>();

  draft(id: string): VaultProfileDraft {
    let draft = this.drafts.get(id);
    if (!draft) {
      draft = new VaultProfileDraft(id, () => this.profiles.revision.update((n) => n + 1));
      this.drafts.set(id, draft);
    }
    return draft;
  }

  /** Drops the draft of a profile that was deleted. */
  forget(id: string): void {
    this.drafts.delete(id);
  }
}
