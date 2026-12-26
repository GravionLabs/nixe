import { Injectable, signal } from "@angular/core";
import { listen } from "@tauri-apps/api/event";

import type { IndexStatus, VaultChange } from "../file/backend";
import { INDEX_EVENT, VAULT_CHANGED_EVENT, VAULT_RESCANNED_EVENT, backend } from "../file/backend";

/** State of the vault index: build progress and a counter that moves whenever notes changed. */
@Injectable({ providedIn: "root" })
export class IndexService {
  readonly status = signal<IndexStatus>({
    state: "idle",
    done: 0,
    total: 0,
    notes: 0,
    error: null,
  });
  /** Incremented after the index applied a batch of vault changes. */
  readonly revision = signal(0);
  private readonly changeListeners = new Set<(changes: readonly VaultChange[]) => void>();

  /** Calls `listener` with every batch of vault changes the index applied; returns the undo. */
  onChanges(listener: (changes: readonly VaultChange[]) => void): () => void {
    this.changeListeners.add(listener);
    return () => this.changeListeners.delete(listener);
  }

  /** Subscribes to the index events. Never throws: without an index the app still works. */
  async init(): Promise<void> {
    try {
      await listen<IndexStatus>(INDEX_EVENT, (e) => this.status.set(e.payload));
      const changed = (e: { payload: VaultChange[] | null }) => {
        this.revision.update((n) => n + 1);
        for (const listener of this.changeListeners) listener(e.payload ?? []);
      };
      await listen<VaultChange[] | null>(VAULT_CHANGED_EVENT, changed);
      await listen<VaultChange[] | null>(VAULT_RESCANNED_EVENT, changed);
      this.status.set(await backend.indexStatus());
    } catch (err) {
      console.warn("index events unavailable", err);
    }
  }
}
