import { Injectable, computed, inject } from "@angular/core";

import { GitService } from "../../core/git/git.service";
import { conflictOriginal, conflictPaths } from "../../core/workspace/tree-model";
import { WorkspaceService } from "../../core/workspace/workspace.service";

export type SyncStatus = "upToDate" | "syncing" | "changes" | "conflict" | "failed";

/**
 * The state of the vault's sync in one word, from the signals the status bar reads (#1408). A conflict
 * is a conflict copy in the vault, so it stays until it is settled; a failed sync shows as such, not as
 * "up to date".
 */
@Injectable({ providedIn: "root" })
export class SyncStateService {
  private readonly git = inject(GitService);
  private readonly workspace = inject(WorkspaceService);

  /** How many notes have a conflict copy next to them. */
  readonly conflicts = computed(
    () =>
      [...conflictPaths(this.workspace.vaultFiles() ?? [])].filter(
        (path) => conflictOriginal(path.slice(path.lastIndexOf("/") + 1)) === null,
      ).length,
  );

  /** Null without a repository. */
  readonly state = computed<SyncStatus | null>(() => {
    const status = this.git.status();
    if (!status) return null;
    const phase = this.git.syncState().phase;
    if (phase === "syncing") return "syncing";
    if (this.conflicts() > 0) return "conflict";
    if (phase === "error") return "failed";
    return status.changes.length > 0 || status.ahead > 0 || status.behind > 0
      ? "changes"
      : "upToDate";
  });
}

/** A function, not a constant: the translation is loaded after the modules are evaluated. */
export function syncStatusLabel(state: SyncStatus): string {
  switch (state) {
    case "upToDate":
      return $localize`:@@syncIndicator.upToDate:Up to date`;
    case "syncing":
      return $localize`:@@sync.syncing:Syncing…`;
    case "changes":
      return $localize`:@@syncIndicator.changes:Local changes`;
    case "conflict":
      return $localize`:@@syncIndicator.conflict:Conflict`;
    case "failed":
      return $localize`:@@syncIndicator.failed:Sync failed`;
  }
}
