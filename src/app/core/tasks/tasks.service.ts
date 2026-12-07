import { Injectable, computed, inject, signal } from "@angular/core";

import type { TaskRow } from "../file/backend";
import { backend } from "../file/backend";
import { IndexService } from "../index/index.service";
import { WorkspaceService } from "../workspace/workspace.service";

export type TasksState = "loading" | "error" | "ready";

/** The open tasks of the vault from the index (#1218); the newest request wins. */
@Injectable({ providedIn: "root" })
export class TasksService {
  private readonly index = inject(IndexService);
  private readonly workspace = inject(WorkspaceService);

  /** Sorted by path and line. */
  readonly rows = signal<TaskRow[]>([]);
  /** The vault `rows` was read from; null before the first answer. */
  private readonly readFrom = signal<string | null>(null);
  private readonly failed = signal(false);
  private request = 0;

  readonly state = computed<TasksState>(() => {
    const status = this.index.status().state;
    if (status === "error") return "error";
    if (status !== "ready") return "loading";
    if (this.failed()) return "error";
    return this.readFrom() === this.workspace.vaultRoot() ? "ready" : "loading";
  });

  /** Changes whenever the tasks must be read again: the index finished or was updated. */
  readonly key = computed(() =>
    [this.workspace.vaultRoot(), this.index.status().state, this.index.revision()].join("|"),
  );

  async refresh(): Promise<void> {
    const request = ++this.request;
    const root = this.workspace.vaultRoot();
    if (!root || this.index.status().state !== "ready") {
      this.rows.set([]);
      this.readFrom.set(null);
      this.failed.set(false);
      return;
    }
    try {
      const rows = await backend.tasks();
      if (request !== this.request) return;
      this.rows.set(rows);
      this.readFrom.set(root);
      this.failed.set(false);
    } catch {
      if (request !== this.request) return;
      this.rows.set([]);
      this.readFrom.set(null);
      this.failed.set(true);
    }
  }
}
