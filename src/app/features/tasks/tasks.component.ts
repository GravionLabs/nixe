import { Component, computed, effect, inject, output, untracked } from "@angular/core";
import { HxButton, HxList, HxListRow, HxMessage, HxSkeleton } from "@gravionlabs/helix-ui";

import type { TaskRow } from "../../core/file/backend";
import { DocumentService } from "../../core/file/document.service";
import { commandErrorMessage } from "../../core/i18n/command-error";
import { pluralForm } from "../../core/i18n/ui-locale";
import { joinPath } from "../../core/markdown/paths";
import { TabsService } from "../../core/tabs/tabs.service";
import { TasksService } from "../../core/tasks/tasks.service";
import { WorkspaceService } from "../../core/workspace/workspace.service";

/** The most tasks the view renders; the header counts all of them. */
export const TASK_LIMIT = 500;

/** Tasks of one note that follow each other under the same heading. */
export interface TaskSection {
  /** Line of its first task; identifies the section in its note. */
  line: number;
  heading: string | null;
  tasks: TaskRow[];
}

export interface TaskNote {
  /** Vault-relative path. */
  path: string;
  title: string;
  /** Folder of the note; empty in the vault root. */
  folder: string;
  sections: TaskSection[];
}

/** Groups rows that are sorted by path and line by note, and in a note by heading. */
export function groupTasks(rows: readonly TaskRow[]): TaskNote[] {
  const notes: TaskNote[] = [];
  for (const row of rows) {
    let note = notes.at(-1);
    if (note?.path !== row.path) {
      const folder = row.path.slice(0, Math.max(row.path.lastIndexOf("/"), 0));
      note = { path: row.path, title: row.title, folder, sections: [] };
      notes.push(note);
    }
    const section = note.sections.at(-1);
    if (section && section.heading === row.heading) section.tasks.push(row);
    else note.sections.push({ line: row.line, heading: row.heading, tasks: [row] });
  }
  return notes;
}

/** Sidebar: the open tasks of all notes of the vault (#1218). */
@Component({
  selector: "app-tasks",
  templateUrl: "./tasks.component.html",
  styleUrl: "./tasks.component.css",
  imports: [HxButton, HxList, HxListRow, HxMessage, HxSkeleton],
})
export class TasksComponent {
  protected readonly tasks = inject(TasksService);
  private readonly tabs = inject(TabsService);
  private readonly workspace = inject(WorkspaceService);
  private readonly doc = inject(DocumentService);

  readonly failed = output<string>();

  protected readonly notes = computed(() => groupTasks(this.tasks.rows().slice(0, TASK_LIMIT)));
  protected readonly limit = TASK_LIMIT;

  constructor() {
    // The list follows the vault while the view is shown.
    effect(() => {
      this.tasks.key();
      untracked(() => void this.tasks.refresh());
    });
  }

  protected countLabel(): string {
    const count = this.tasks.rows().length;
    return pluralForm(count) === "one"
      ? $localize`:@@tasks.count.one:${count}:count: open task`
      : $localize`:@@tasks.count.other:${count}:count: open tasks`;
  }

  /** The note of the group is the one in the editor. */
  protected isCurrent(note: TaskNote): boolean {
    const root = this.workspace.vaultRoot();
    return !!root && this.doc.path() === joinPath(root, note.path);
  }

  protected async open(task: TaskRow, pin = false): Promise<void> {
    const root = this.workspace.vaultRoot();
    if (!root) return;
    const path = joinPath(root, task.path);
    try {
      if (pin) await this.tabs.openPinned(path, { line: task.line });
      else await this.tabs.openPreview(path, { line: task.line });
    } catch (err) {
      this.failed.emit(commandErrorMessage(err));
    }
  }
}
