import { Injectable, computed, inject, signal } from "@angular/core";

import type { TaskRow } from "../file/backend";
import { backend } from "../file/backend";
import { NoteEditService } from "../file/note-edit.service";
import { IndexService } from "../index/index.service";
import { joinPath } from "../markdown/paths";
import { checkTask } from "../markdown/task-toggle";
import { WorkspaceService } from "../workspace/workspace.service";

export type TasksState = "loading" | "error" | "ready";

/** Identifies a listed task. */
export const taskKey = (task: TaskRow): string => `${task.path}:${task.line}`;

/** The tasks of the vault from the index (#1218) and their checkboxes (#1219). */
@Injectable({ providedIn: "root" })
export class TasksService {
  private readonly index = inject(IndexService);
  private readonly workspace = inject(WorkspaceService);
  private readonly notes = inject(NoteEditService);

  /** Also list the done tasks; kept until the app closes. */
  readonly showDone = signal(false);
  /** The tasks whose edit is running, by `taskKey`. */
  readonly pending = signal<ReadonlySet<string>>(new Set());
  /** Sorted by path and line; the newest request wins. */
  readonly rows = signal<TaskRow[]>([]);
  /** The vault `rows` was read from; null before the first answer. */
  private readonly readFrom = signal<string | null>(null);
  private readonly failed = signal(false);
  private request = 0;
  /** A read, or the new start of the index, is running. */
  readonly busy = signal(false);

  readonly state = computed<TasksState>(() => {
    const status = this.index.status().state;
    if (status === "error") return "error";
    if (status !== "ready") return "loading";
    if (this.failed()) return "error";
    return this.readFrom() === this.workspace.vaultRoot() ? "ready" : "loading";
  });

  /** Changes whenever the tasks must be read again: the index or the filter changed. */
  readonly key = computed(() =>
    [
      this.workspace.vaultRoot(),
      this.index.status().state,
      this.index.revision(),
      this.showDone(),
    ].join("|"),
  );

  async refresh(): Promise<void> {
    const request = ++this.request;
    const root = this.workspace.vaultRoot();
    if (!root || this.index.status().state !== "ready") {
      this.rows.set([]);
      this.readFrom.set(null);
      this.failed.set(false);
      this.busy.set(false);
      return;
    }
    this.busy.set(true);
    try {
      const rows = await backend.tasks(this.showDone() ? { done: true } : {});
      if (request !== this.request) return;
      this.rows.set(rows);
      this.readFrom.set(root);
      this.failed.set(false);
      this.busy.set(false);
    } catch {
      if (request !== this.request) return;
      this.rows.set([]);
      this.readFrom.set(null);
      this.failed.set(true);
      this.busy.set(false);
    }
  }

  /**
   * Checks `task` off or opens it again in its note. Rejects, with the note unchanged, when that
   * was not possible. Edits of one note are written in the order of the calls.
   */
  async setDone(task: TaskRow, done: boolean): Promise<void> {
    const root = this.workspace.vaultRoot();
    const key = taskKey(task);
    if (!root || this.pending().has(key)) return;
    this.pending.update((keys) => new Set(keys).add(key));
    try {
      await this.notes.editText(joinPath(root, task.path), (text) =>
        checkTask(text, task.line - 1, task.source, done),
      );
      const source = task.source.replace(/\[[ xX]\]/, done ? "[x]" : "[ ]");
      // The row shows what was written until the index has read the note again.
      if (this.workspace.vaultRoot() === root)
        this.rows.update((rows) =>
          rows.map((r) => (taskKey(r) === key ? { ...r, done, source } : r)),
        );
    } finally {
      this.pending.update((keys) => {
        const left = new Set(keys);
        left.delete(key);
        return left;
      });
    }
  }

  /** After an error: starts a failed index again, otherwise reads the tasks again. */
  async retry(): Promise<void> {
    const root = this.workspace.vaultRoot();
    if (!root || this.index.status().state !== "error") return this.refresh();
    this.busy.set(true);
    try {
      await backend.indexStart(root);
    } catch {
      // The index stays failed, so the view keeps showing the error.
    } finally {
      this.busy.set(false);
    }
  }
}
