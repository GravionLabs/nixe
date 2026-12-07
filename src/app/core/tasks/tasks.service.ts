import { Injectable, computed, inject, linkedSignal, signal } from "@angular/core";

import type { TaskFilter, TaskRow } from "../file/backend";
import { backend } from "../file/backend";
import { NoteEditService } from "../file/note-edit.service";
import { IndexService } from "../index/index.service";
import { joinPath } from "../markdown/paths";
import { checkTask } from "../markdown/task-toggle";
import { WorkspaceService } from "../workspace/workspace.service";

export type TasksState = "loading" | "error" | "ready";

/** How long the text field waits for the next key before the tasks are read. */
export const TEXT_DEBOUNCE_MS = 150;

/** Identifies a listed task. */
export const taskKey = (task: TaskRow): string => `${task.path}:${task.line}`;

/** The tasks of the vault from the index (#1218), their checkboxes (#1219) and filters (#1220). */
@Injectable({ providedIn: "root" })
export class TasksService {
  private readonly index = inject(IndexService);
  private readonly workspace = inject(WorkspaceService);
  private readonly notes = inject(NoteEditService);

  /** Also list the done tasks; kept until the app closes. */
  readonly showDone = signal(false);
  /** The text field; the filters are kept until another vault opens, then they are empty. */
  readonly text = this.perVault();
  /** `text` once no key followed for `TEXT_DEBOUNCE_MS`. */
  private readonly wantedText = this.perVault();
  private textTimer: ReturnType<typeof setTimeout> | undefined;
  /** Vault-relative folder, including those below; empty for all. */
  readonly folder = this.perVault();
  /** Tag without `#`, including nested ones; empty for all. */
  readonly tag = this.perVault();
  /** The tags of the index, by name. */
  readonly tags = signal<readonly string[]>([]);
  private tagRequest = 0;
  /** Every folder that holds a file of the vault, by path. */
  readonly folders = computed(() => {
    const folders = new Set<string>();
    for (const file of this.workspace.vaultFiles() ?? []) {
      for (let at = file.indexOf("/"); at > 0; at = file.indexOf("/", at + 1))
        folders.add(file.slice(0, at));
    }
    return [...folders].sort((a, b) => a.localeCompare(b));
  });
  /** Whether `rows` were read with a text, folder or tag. */
  readonly filtered = signal(false);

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

  /** Changes with the vault and what the index holds of it. */
  readonly indexKey = computed(() =>
    [this.workspace.vaultRoot(), this.index.status().state, this.index.revision()].join("|"),
  );

  /** Changes whenever the tasks must be read again: the index or a filter changed. */
  readonly key = computed(() => JSON.stringify([this.indexKey(), this.showDone(), this.filter()]));

  private readonly filter = computed<TaskFilter>(() => {
    const text = this.wantedText();
    const folder = this.folder();
    const tag = this.tag();
    return {
      ...(text && { text }),
      ...(folder && { path: `${folder}/` }),
      ...(tag && { tags: [tag] }),
    };
  });

  setText(text: string): void {
    this.text.set(text);
    clearTimeout(this.textTimer);
    this.textTimer = setTimeout(() => {
      // Cleared meanwhile, for example by another vault.
      if (this.text() === text) this.wantedText.set(text);
    }, TEXT_DEBOUNCE_MS);
  }

  clearFilters(): void {
    clearTimeout(this.textTimer);
    this.text.set("");
    this.wantedText.set("");
    this.folder.set("");
    this.tag.set("");
  }

  async loadTags(): Promise<void> {
    const request = ++this.tagRequest;
    const ready = this.workspace.vaultRoot() && this.index.status().state === "ready";
    const tags = ready ? await backend.tags().catch(() => []) : [];
    if (request !== this.tagRequest) return;
    this.tags.set(tags.map((t) => t.tag).sort((a, b) => a.localeCompare(b)));
  }

  /** A text that is empty again in another vault. */
  private perVault() {
    return linkedSignal({ source: () => this.workspace.vaultRoot(), computation: () => "" });
  }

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
      const filter = this.filter();
      const rows = await backend.tasks({ ...filter, ...(this.showDone() && { done: true }) });
      if (request !== this.request) return;
      this.rows.set(rows);
      this.filtered.set(Object.keys(filter).length > 0);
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
