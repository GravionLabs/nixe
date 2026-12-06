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
import type { HxAutoCompleteEvent } from "@gravionlabs/helix-ui";
import {
  HxAutoComplete,
  HxButton,
  HxDatePicker,
  HxInputNumber,
  HxSelect,
  HxTooltip,
} from "@gravionlabs/helix-ui";

import type { PropertyType } from "../../core/file/backend-index";
import {
  FILE_FIELD_TYPES,
  conditionExpression,
  fieldProperty,
  numberLiteral,
  propertyField,
  takesValue,
  validValue,
} from "./base-filter";
import type { FilterCondition, FilterKind, FilterValue, PropertyOperator } from "./base-filter";

/** A row of the bar: a condition, or one whose folder, tag, property or value is not chosen yet. */
type FilterRow =
  | { kind: "folder" | "tag"; negated: boolean; value: string | null }
  | {
      kind: "property";
      field: string | null;
      operator: PropertyOperator;
      value: FilterValue | null;
    };

/** A property of the vault and the type of its values (command `properties`). */
export interface FilterProperty {
  name: string;
  type: PropertyType;
}

interface Option<T> {
  label: string;
  value: T;
}

/** The operators a property row offers by the type of the property (#1030). */
const TYPE_OPERATORS: Record<PropertyType, PropertyOperator[]> = {
  text: ["is", "isNot", "contains", "isEmpty", "isNotEmpty"],
  list: ["contains", "is", "isNot", "isEmpty", "isNotEmpty"],
  number: ["is", "isNot", "lt", "le", "gt", "ge", "isEmpty", "isNotEmpty"],
  date: ["is", "isNot", "lt", "le", "gt", "ge", "isEmpty", "isNotEmpty"],
  // No *is empty*: `isEmpty()` is an error on a boolean and stops the whole base.
  checkbox: ["isChecked", "isNotChecked"],
};

/**
 * The filter bar of a base tab (#1017, #1030): one row per condition of the shown view, joined with
 * **and**. It never writes: every change of the conditions is handed to the tab. A row whose folder,
 * tag, property or value is not chosen yet stays in the bar only; a typed value is handed over when
 * the field is left, with Enter, or when a value of the list is chosen.
 */
@Component({
  selector: "app-base-filter-bar",
  templateUrl: "./base-filter-bar.component.html",
  styleUrl: "./base-filter-bar.component.css",
  imports: [HxAutoComplete, HxButton, HxDatePicker, HxInputNumber, HxSelect, HxTooltip],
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
  /** The properties of the notes, most used first, with the type of their values. */
  @Input() properties: FilterProperty[] = [];
  /** The values of a property in the index, most used first (`propertyValues`). */
  @Input() propertyValues: (name: string) => Promise<string[]> = () => Promise.resolve([]);
  /** The conditions the view should have now. */
  @Output() readonly changed = new EventEmitter<FilterCondition[]>();
  /** **Edit base**: the YAML of the base is shown. */
  @Output() readonly editBase = new EventEmitter<void>();

  @ViewChildren("kind") private kindSelects!: QueryList<HxSelect>;
  @ViewChild("addButton") private addButton?: ElementRef<HTMLButtonElement>;

  private read: FilterCondition[] | null = [];
  protected readonly rows = signal<FilterRow[]>([]);
  /** The values the open value field lists. */
  protected readonly suggestions = signal<string[]>([]);
  /** The values of each field, once loaded. */
  private readonly loaded = new Map<string, Promise<string[]>>();
  /** The day of each date value as the date picker takes it. */
  private readonly days = new WeakMap<FilterValue, Date>();
  /** A value chosen from the list of a text field is handed over at once; a typed one is not. */
  private chosen: ReturnType<typeof setTimeout> | undefined;

  protected readonly kindOptions: Option<FilterKind>[] = [
    { label: $localize`:@@base.filter.folder:Folder`, value: "folder" },
    { label: $localize`:@@base.filter.tag:Tag`, value: "tag" },
    { label: $localize`:@@base.filter.property:Property`, value: "property" },
  ];
  private readonly folderOperators: Option<boolean>[] = [
    { label: $localize`:@@base.filter.is:is`, value: false },
    { label: $localize`:@@base.filter.isNot:is not`, value: true },
  ];
  private readonly tagOperators: Option<boolean>[] = [
    { label: $localize`:@@base.filter.has:has`, value: false },
    { label: $localize`:@@base.filter.hasNot:has not`, value: true },
  ];
  private readonly operatorLabels: Record<PropertyOperator, string> = {
    is: $localize`:@@base.filter.is:is`,
    isNot: $localize`:@@base.filter.isNot:is not`,
    contains: $localize`:@@base.filter.contains:contains`,
    isEmpty: $localize`:@@base.filter.isEmpty:is empty`,
    isNotEmpty: $localize`:@@base.filter.isNotEmpty:is not empty`,
    lt: "<",
    le: "≤",
    gt: ">",
    ge: "≥",
    isChecked: $localize`:@@base.filter.isChecked:is checked`,
    isNotChecked: $localize`:@@base.filter.isNotChecked:is not checked`,
  };
  protected readonly kindLabel = $localize`:@@base.filter.kind:Condition`;
  protected readonly operatorLabel = $localize`:@@base.filter.operator:Operator`;
  protected readonly folderLabel = $localize`:@@base.filter.folder:Folder`;
  protected readonly tagLabel = $localize`:@@base.filter.tag:Tag`;
  protected readonly propertyLabel = $localize`:@@base.filter.property:Property`;
  protected readonly valueLabel = $localize`:@@base.filter.value:Value`;
  protected readonly searchLabel = $localize`:@@base.column.filter:Filter`;
  protected readonly removeLabel = $localize`:@@base.filter.remove:Remove condition`;
  protected readonly chooseFolder = $localize`:@@base.filter.chooseFolder:Choose a folder`;
  protected readonly chooseTag = $localize`:@@base.filter.chooseTag:Choose a tag`;
  protected readonly chooseProperty = $localize`:@@base.filter.chooseProperty:Choose a property`;
  protected readonly noFolder = $localize`:@@base.filter.noFolder:No folders`;
  protected readonly noTag = $localize`:@@base.filter.noTag:No tags`;
  protected readonly noProperty = $localize`:@@base.filter.noProperty:No properties`;
  protected readonly noValue = $localize`:@@base.filter.noValue:No values`;
  protected readonly takesValue = takesValue;

  protected operators(row: FilterRow): Option<boolean>[] {
    return row.kind === "folder" ? this.folderOperators : this.tagOperators;
  }

  // The option lists keep their identity while their input does: `HxSelect` tracks its options by
  // identity, and a new array on every change detection replaces the option under the pointer
  // before the click ends (#1156). Each cache is keyed by the input array, so a new one drops it.
  private readonly nameOptions = new WeakMap<string[], Option<string>[]>();
  private readonly nameExtras = new WeakMap<string[], Map<string, Option<string>[]>>();
  private readonly fieldOptions = new WeakMap<FilterProperty[], Option<string>[]>();
  private readonly fieldExtras = new WeakMap<FilterProperty[], Map<string, Option<string>[]>>();
  private readonly operatorOptions = new Map<string, Option<PropertyOperator>[]>();

  /** The folders or tags of the vault, and the one the row names when the vault has it not. */
  protected values(row: FilterRow): Option<string>[] {
    if (row.kind === "property") return [];
    const names = row.kind === "folder" ? this.folders : this.tags;
    let base = this.nameOptions.get(names);
    if (!base) {
      base = names.map((name) => ({ label: name === "" ? "/" : name, value: name }));
      this.nameOptions.set(names, base);
    }
    const value = row.value;
    if (value === null || names.includes(value)) return base;
    return this.extra(this.nameExtras, names, value, () => [
      { label: value === "" ? "/" : value, value },
      ...base,
    ]);
  }

  /** The properties and `file.` fields, and the one the row names when the list has it not. */
  protected fields(row: FilterRow): Option<string>[] {
    let options = this.fieldOptions.get(this.properties);
    if (!options) {
      options = [
        ...this.properties.map((p) => ({ label: p.name, value: propertyField(p.name) })),
        ...Object.keys(FILE_FIELD_TYPES).map((field) => ({ label: field, value: field })),
      ];
      this.fieldOptions.set(this.properties, options);
    }
    const field = row.kind === "property" ? row.field : null;
    if (field === null || options.some((o) => o.value === field)) return options;
    const base = options;
    return this.extra(this.fieldExtras, this.properties, field, () => [
      { label: fieldProperty(field) ?? field, value: field },
      ...base,
    ]);
  }

  /** The operators of the type of the row's field, and the one the row has when they lack it. */
  protected propertyOperators(row: FilterRow): Option<PropertyOperator>[] {
    if (row.kind !== "property") return [];
    const type = this.typeOf(row);
    const operators = TYPE_OPERATORS[type];
    const key = operators.includes(row.operator) ? type : `${type}+${row.operator}`;
    let options = this.operatorOptions.get(key);
    if (!options) {
      const all = operators.includes(row.operator) ? operators : [...operators, row.operator];
      options = all.map((value) => ({ label: this.operatorLabels[value], value }));
      this.operatorOptions.set(key, options);
    }
    return options;
  }

  private extra<K extends object, T>(
    caches: WeakMap<K, Map<string, T[]>>,
    input: K,
    key: string,
    build: () => T[],
  ): T[] {
    let map = caches.get(input);
    if (!map) {
      map = new Map();
      caches.set(input, map);
    }
    let options = map.get(key);
    if (!options) {
      options = build();
      map.set(key, options);
    }
    return options;
  }

  /** The field the value of a row is typed in: text, number or date. */
  protected valueType(row: FilterRow): FilterValue["type"] {
    if (row.kind !== "property") return "text";
    if (row.value) return row.value.type;
    if (row.operator === "contains") return "text";
    const type = this.typeOf(row);
    return type === "number" || type === "date" ? type : "text";
  }

  protected textOf(row: FilterRow): string | null {
    return row.kind === "property" && row.value?.type === "text" ? row.value.text : null;
  }

  protected numberOf(row: FilterRow): number | null {
    if (row.kind !== "property" || row.value?.type !== "number") return null;
    return Number(row.value.text);
  }

  protected dayOf(row: FilterRow): Date | null {
    if (row.kind !== "property" || row.value?.type !== "date") return null;
    const value = row.value;
    let day = this.days.get(value);
    if (!day) {
      const [y, m, d] = value.text.split("-").map(Number);
      day = new Date(y!, m! - 1, d);
      this.days.set(value, day);
    }
    return day;
  }

  protected setKind(index: number, kind: unknown): void {
    if (kind !== "folder" && kind !== "tag" && kind !== "property") return;
    // A folder is no tag and no property: the row asks for its value again.
    this.update(index, (row) => {
      if (row.kind === kind) return row;
      if (kind === "property") return { kind, field: null, operator: "is", value: null };
      return { kind, negated: row.kind === "property" ? false : row.negated, value: null };
    });
  }

  protected setNegated(index: number, negated: unknown): void {
    if (typeof negated !== "boolean") return;
    this.update(index, (row) => (row.kind === "property" ? row : { ...row, negated }));
  }

  protected setValue(index: number, value: unknown): void {
    if (typeof value !== "string") return;
    this.update(index, (row) => (row.kind === "property" ? row : { ...row, value }));
  }

  /** Another property or field: the operator stays when its type has it, the value is chosen again. */
  protected setField(index: number, field: unknown): void {
    if (typeof field !== "string") return;
    this.update(index, (row) => {
      if (row.kind !== "property" || row.field === field) return row;
      const operators = TYPE_OPERATORS[this.typeOfField(field, null)];
      const operator = operators.includes(row.operator) ? row.operator : operators[0]!;
      return { kind: "property", field, operator, value: null };
    });
  }

  /** Another operator: the value stays unless the operator takes none or another kind of value. */
  protected setOperator(index: number, operator: unknown): void {
    if (typeof operator !== "string" || !(operator in this.operatorLabels)) return;
    const op = operator as PropertyOperator;
    this.update(index, (row) => {
      if (row.kind !== "property") return row;
      const keep = takesValue(op) && (op !== "contains" || row.value?.type === "text");
      return { ...row, operator: op, value: keep ? row.value : null };
    });
  }

  /** A text typed or chosen: kept in the row, handed over by `commit` or a choice from the list. */
  protected setText(index: number, text: unknown): void {
    const value: FilterValue | null =
      typeof text === "string" && text !== "" ? { type: "text", text } : null;
    this.draft(index, value);
    clearTimeout(this.chosen);
    // Typing is followed by an input event, which cancels this; a choice from the list is not.
    this.chosen = setTimeout(() => this.emit());
  }

  /** The text field got an input event: the change was typed, not chosen. */
  protected typed(): void {
    clearTimeout(this.chosen);
  }

  protected setNumber(index: number, n: unknown): void {
    const text = typeof n === "number" ? numberLiteral(n) : null;
    this.draft(index, text === null ? null : { type: "number", text });
  }

  /** A day of the date picker is handed over at once. */
  protected setDay(index: number, day: unknown): void {
    if (!(day instanceof Date) || Number.isNaN(day.getTime())) return;
    const text = [
      String(day.getFullYear()).padStart(4, "0"),
      String(day.getMonth() + 1).padStart(2, "0"),
      String(day.getDate()).padStart(2, "0"),
    ].join("-");
    this.draft(index, { type: "date", text });
    this.emit();
  }

  /** The value field was left or Enter pressed: the rows are handed over. */
  protected commit(): void {
    clearTimeout(this.chosen);
    this.emit();
  }

  /** The values the text field of `row` lists for what is typed, most used first. */
  protected async search(row: FilterRow, event: HxAutoCompleteEvent): Promise<void> {
    if (row.kind !== "property" || row.field === null) {
      this.suggestions.set([]);
      return;
    }
    const values = await this.valuesOf(row.field);
    const query = event.query.toLowerCase();
    this.suggestions.set(values.filter((v) => v.toLowerCase().includes(query)));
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

  /** The values of a field: the tags and folders for those of `file.`, else from the index. */
  private valuesOf(field: string): Promise<string[]> {
    if (field === "file.tags") return Promise.resolve(this.tags);
    if (field === "file.folder") return Promise.resolve(this.folders);
    const name = fieldProperty(field);
    if (name === null) return Promise.resolve([]);
    let values = this.loaded.get(name);
    if (!values) {
      values = this.propertyValues(name).catch(() => []);
      this.loaded.set(name, values);
    }
    return values;
  }

  private typeOf(row: FilterRow & { kind: "property" }): PropertyType {
    return row.field === null ? "text" : this.typeOfField(row.field, row);
  }

  /** The type of a field: of `file.`, of the vault, else what the row's condition suggests. */
  private typeOfField(field: string, row: (FilterRow & { kind: "property" }) | null): PropertyType {
    const fileType = FILE_FIELD_TYPES[field];
    if (fileType) return fileType;
    const name = fieldProperty(field)!.toLowerCase();
    const property = this.properties.find((p) => p.name.toLowerCase() === name);
    if (property) return property.type;
    if (row?.operator === "isChecked" || row?.operator === "isNotChecked") return "checkbox";
    if (row?.value?.type === "number" || row?.value?.type === "date") return row.value.type;
    return "text";
  }

  /** Changes the value of a property row without handing it over. */
  private draft(index: number, value: FilterValue | null): void {
    this.rows.update((rows) =>
      rows.map((row, i) => (i === index && row.kind === "property" ? { ...row, value } : row)),
    );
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
  return rows.flatMap((row): FilterCondition[] => {
    if (row.kind !== "property") {
      return row.value === null ? [] : [{ kind: row.kind, negated: row.negated, value: row.value }];
    }
    if (row.field === null) return [];
    if (!takesValue(row.operator)) {
      return [{ kind: "property", field: row.field, operator: row.operator, value: null }];
    }
    if (row.value === null || !validValue(row.value)) return [];
    return [{ kind: "property", field: row.field, operator: row.operator, value: row.value }];
  });
}

/** Two lists of conditions are the same when they are written the same. */
function sameConditions(a: FilterCondition[], b: FilterCondition[]): boolean {
  return (
    a.length === b.length &&
    a.every((c, i) => conditionExpression(c) === conditionExpression(b[i]!))
  );
}
