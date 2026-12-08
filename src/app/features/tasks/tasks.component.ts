import {
  Component,
  Injector,
  afterNextRender,
  computed,
  effect,
  inject,
  output,
  untracked,
} from "@angular/core";
import {
  HxButton,
  HxCheckbox,
  HxField,
  HxInput,
  HxList,
  HxListRow,
  HxMessage,
  HxSelect,
  HxSkeleton,
  HxSwitch,
} from "@gravionlabs/helix-ui";

import type { TaskRow } from "../../core/file/backend";
import { commandErrorMessage } from "../../core/i18n/command-error";
import { pluralForm } from "../../core/i18n/ui-locale";
import { joinPath } from "../../core/markdown/paths";
import { TabsService } from "../../core/tabs/tabs.service";
import { TasksService, taskKey } from "../../core/tasks/tasks.service";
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

/** The choices of a filter: *All* and `values`, with `chosen` even when it is gone. */
function choices(values: readonly string[], chosen: string, label = (value: string) => value) {
  const all = chosen && !values.includes(chosen) ? [chosen, ...values] : values;
  return [
    { value: "", label: $localize`:@@tasks.filter.all:All` },
    ...all.map((value) => ({ value, label: label(value) })),
  ];
}

/** Sidebar: the tasks of all notes of the vault (#1218), checkboxes (#1219), filters (#1220). */
@Component({
  selector: "app-tasks",
  templateUrl: "./tasks.component.html",
  styleUrl: "./tasks.component.css",
  imports: [
    HxButton,
    HxCheckbox,
    HxField,
    HxInput,
    HxList,
    HxListRow,
    HxMessage,
    HxSelect,
    HxSkeleton,
    HxSwitch,
  ],
})
export class TasksComponent {
  protected readonly tasks = inject(TasksService);
  private readonly tabs = inject(TabsService);
  private readonly workspace = inject(WorkspaceService);
  private readonly injector = inject(Injector);

  readonly failed = output<string>();

  protected readonly notes = computed(() => groupTasks(this.tasks.rows().slice(0, TASK_LIMIT)));
  protected readonly openCount = computed(
    () => this.tasks.rows().filter((task) => !task.done).length,
  );
  protected readonly folderOptions = computed(() =>
    choices(this.tasks.folders(), this.tasks.folder()),
  );
  protected readonly tagOptions = computed(() =>
    choices(this.tasks.tags(), this.tasks.tag(), (tag) => `#${tag}`),
  );
  protected readonly limit = TASK_LIMIT;
  protected readonly key = taskKey;

  constructor() {
    // The list follows the vault while the view is shown.
    effect(() => {
      this.tasks.key();
      untracked(() => void this.tasks.refresh());
    });
    effect(() => {
      this.tasks.indexKey();
      untracked(() => void this.tasks.loadTags());
    });
  }

  protected countLabel(): string {
    const count = this.openCount();
    return pluralForm(count) === "one"
      ? $localize`:@@tasks.count.one:${count}:count: open task`
      : $localize`:@@tasks.count.other:${count}:count: open tasks`;
  }

  protected listLabel(): string {
    return this.tasks.showDone()
      ? $localize`:@@tasks.list.all:All tasks`
      : $localize`:@@tasks.list.aria:Open tasks`;
  }

  /** Writes the state of the box to the note; a box whose edit failed goes back. */
  protected async check(task: TaskRow, box: HTMLInputElement): Promise<void> {
    const done = box.checked;
    const focused = document.activeElement === box;
    try {
      await this.tasks.setDone(task, done);
    } catch (err) {
      box.checked = !done;
      this.failed.emit(commandErrorMessage(err));
    }
    if (!focused) return;
    // A control that was disabled lost the focus.
    afterNextRender(
      () => {
        if (document.activeElement === document.body) box.focus();
      },
      { injector: this.injector },
    );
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
