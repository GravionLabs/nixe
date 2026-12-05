import type { ElementRef, QueryList } from "@angular/core";
import {
  Component,
  EventEmitter,
  Input,
  Output,
  ViewChild,
  ViewChildren,
  signal,
} from "@angular/core";
import { HxButton, HxSelect, HxTooltip } from "@gravionlabs/helix-ui";

import type { FilterCondition, FilterKind } from "./base-filter";

/** A row of the bar: a condition, or one whose folder or tag is not chosen yet. */
interface FilterRow {
  kind: FilterKind;
  negated: boolean;
  value: string | null;
}

interface Option<T> {
  label: string;
  value: T;
}

/**
 * The filter bar of a base tab (#1017): one row per condition of the shown view, joined with
 * **and**. It never writes: every change of the conditions is handed to the tab. A row whose folder
 * or tag is not chosen yet stays in the bar only.
 */
@Component({
  selector: "app-base-filter-bar",
  templateUrl: "./base-filter-bar.component.html",
  styleUrl: "./base-filter-bar.component.css",
  imports: [HxButton, HxSelect, HxTooltip],
})
export class BaseFilterBarComponent {
  // Decorators, not signal inputs and queries: the JIT-compiled specs support only these.
  /**
   * The conditions of the `filters` of the view; null when the bar cannot read them. The rows
   * follow, unless they hold these conditions already (with a row still being chosen).
   */
  @Input({ required: true }) set conditions(conditions: FilterCondition[] | null) {
    this.read = conditions;
    if (conditions === null) {
      this.rows.set([]);
      return;
    }
    if (!sameConditions(complete(this.rows()), conditions)) {
      this.rows.set(conditions.map((c) => ({ ...c })));
    }
  }
  get conditions(): FilterCondition[] | null {
    return this.read;
  }
  /** The `filters` of the view as text, shown when the bar cannot read them. */
  @Input() viewText = "";
  /** The `filters` of the whole base as text; null without them. */
  @Input() baseText: string | null = null;
  /** The folders of the vault, relative to it. */
  @Input() folders: string[] = [];
  /** The tags of the vault, without `#`. */
  @Input() tags: string[] = [];
  /** The conditions the view should have now. */
  @Output() readonly changed = new EventEmitter<FilterCondition[]>();
  /** **Edit base**: the YAML of the base is shown. */
  @Output() readonly editBase = new EventEmitter<void>();

  @ViewChildren("kind") private kindSelects!: QueryList<HxSelect>;
  @ViewChild("addButton") private addButton?: ElementRef<HTMLButtonElement>;

  private read: FilterCondition[] | null = [];
  protected readonly rows = signal<FilterRow[]>([]);

  protected readonly kindOptions: Option<FilterKind>[] = [
    { label: $localize`:@@base.filter.folder:Folder`, value: "folder" },
    { label: $localize`:@@base.filter.tag:Tag`, value: "tag" },
  ];
  private readonly folderOperators: Option<boolean>[] = [
    { label: $localize`:@@base.filter.is:is`, value: false },
    { label: $localize`:@@base.filter.isNot:is not`, value: true },
  ];
  private readonly tagOperators: Option<boolean>[] = [
    { label: $localize`:@@base.filter.has:has`, value: false },
    { label: $localize`:@@base.filter.hasNot:has not`, value: true },
  ];
  protected readonly kindLabel = $localize`:@@base.filter.kind:Condition`;
  protected readonly operatorLabel = $localize`:@@base.filter.operator:Operator`;
  protected readonly folderLabel = $localize`:@@base.filter.folder:Folder`;
  protected readonly tagLabel = $localize`:@@base.filter.tag:Tag`;
  protected readonly searchLabel = $localize`:@@base.column.filter:Filter`;
  protected readonly removeLabel = $localize`:@@base.filter.remove:Remove condition`;
  protected readonly chooseFolder = $localize`:@@base.filter.chooseFolder:Choose a folder`;
  protected readonly chooseTag = $localize`:@@base.filter.chooseTag:Choose a tag`;
  protected readonly noFolder = $localize`:@@base.filter.noFolder:No folders`;
  protected readonly noTag = $localize`:@@base.filter.noTag:No tags`;

  protected operators(row: FilterRow): Option<boolean>[] {
    return row.kind === "folder" ? this.folderOperators : this.tagOperators;
  }

  /** The folders or tags of the vault, and the one the row names when the vault has it not. */
  protected values(row: FilterRow): Option<string>[] {
    const names = row.kind === "folder" ? this.folders : this.tags;
    const all = row.value !== null && !names.includes(row.value) ? [row.value, ...names] : names;
    return all.map((name) => ({ label: name === "" ? "/" : name, value: name }));
  }

  protected setKind(index: number, kind: unknown): void {
    if (kind !== "folder" && kind !== "tag") return;
    // A folder is no tag: the row asks for its value again.
    this.update(index, (row) =>
      row.kind === kind ? row : { kind, negated: row.negated, value: null },
    );
  }

  protected setNegated(index: number, negated: unknown): void {
    if (typeof negated !== "boolean") return;
    this.update(index, (row) => ({ ...row, negated }));
  }

  protected setValue(index: number, value: unknown): void {
    if (typeof value !== "string") return;
    this.update(index, (row) => ({ ...row, value }));
  }

  /** **Add condition**: a Folder row; it is written once its folder is chosen. */
  protected add(): void {
    this.rows.update((rows) => [...rows, { kind: "folder", negated: false, value: null }]);
    // The new row takes the focus once it is drawn.
    setTimeout(() => this.kindSelects?.last?.focus());
  }

  protected remove(index: number): void {
    this.rows.update((rows) => rows.filter((_, i) => i !== index));
    this.emit();
    setTimeout(() => this.addButton?.nativeElement.focus());
  }

  private update(index: number, change: (row: FilterRow) => FilterRow): void {
    this.rows.update((rows) => rows.map((row, i) => (i === index ? change(row) : row)));
    this.emit();
  }

  /** Hands the complete rows to the tab when they differ from what the view has. */
  private emit(): void {
    const conditions = complete(this.rows());
    if (this.read !== null && !sameConditions(conditions, this.read)) {
      this.read = conditions;
      this.changed.emit(conditions);
    }
  }
}

function complete(rows: FilterRow[]): FilterCondition[] {
  return rows.flatMap((row) =>
    row.value === null ? [] : [{ kind: row.kind, negated: row.negated, value: row.value }],
  );
}

function sameConditions(a: FilterCondition[], b: FilterCondition[]): boolean {
  return (
    a.length === b.length &&
    a.every(
      (c, i) => c.kind === b[i]!.kind && c.negated === b[i]!.negated && c.value === b[i]!.value,
    )
  );
}
