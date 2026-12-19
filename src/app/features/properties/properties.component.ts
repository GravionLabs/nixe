import { NgTemplateOutlet } from "@angular/common";
import {
  Component,
  EventEmitter,
  Input,
  Output,
  computed,
  inject,
  output,
  signal,
} from "@angular/core";
import { HxButton, HxCheckbox, HxInput, HxSelect, HxTooltip } from "@gravionlabs/helix-ui";

import { backend } from "../../core/file/backend";
import { SettingsService } from "../../core/settings/settings.service";
import { DocumentService } from "../../core/file/document.service";
import { editFrontmatter, type PropertyEdit } from "../../core/markdown/frontmatter-edit";
import { splitFrontmatter } from "../../core/markdown/frontmatter";
import { toProperties, type Property, type PropertyType } from "../../core/markdown/properties";
import {
  newPropertyTypes,
  chipSuggestions,
  chipText,
  chipsEditable,
  chipsOf,
  initialValue,
  propertiesSummary,
  isDateOnly,
  listItems,
  parseNumber,
  storedItems,
} from "../../core/markdown/properties-edit";
import type { ScriptIssue } from "../../core/file/backend";
import { SCRIPT_KEYS, isScriptKey, placeIssues } from "../../core/scripts/script-fields";
import { ScriptPropertiesComponent } from "./script-properties.component";
import { commandErrorMessage } from "../../core/i18n/command-error";

const today = (): string => {
  const d = new Date();
  const pad = (n: number): string => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
};

/** The properties of the open note, edited in place; every change is written into the frontmatter. */
@Component({
  selector: "app-properties",
  templateUrl: "./properties.component.html",
  styleUrl: "./properties.component.css",
  imports: [
    NgTemplateOutlet,
    HxButton,
    HxCheckbox,
    HxInput,
    HxSelect,
    HxTooltip,
    ScriptPropertiesComponent,
  ],
  host: { "[class.in-editor]": "inEditor()", "[class.in-sidebar]": "panel()" },
})
export class PropertiesComponent {
  // `@Output` (not `output()`) so a template listener also works in the JIT-compiled tests.
  @Output() readonly failed = new EventEmitter<string>();

  /**
   * The frontmatter text of the live preview (#375). Set: the component shows this text and hands a
   * change to `edited` instead of writing the note. Unset: it shows and writes the open note.
   */
  // `sourceText` is the input: a setter feeding a signal, as in DiffComponent.
  protected readonly source = signal<string | null>(null);
  @Input() set sourceText(value: string | null) {
    this.source.set(value);
  }
  /** The new frontmatter text after a change made in the block (live preview only). */
  @Output() readonly edited = new EventEmitter<string>();
  /** The user asked for the YAML of the block in the editor (live preview only). */
  readonly editSource = output<void>();
  /**
   * The properties panel of the sidebar (#376): always unfolded whatever the display setting says,
   * with an empty state and buttons to reorder; `sourceText` is then the whole note text.
   */
  protected readonly panel = signal(false);
  @Input() set sidebarPanel(value: boolean) {
    this.panel.set(value);
  }
  /**
   * The note is an agent script (#298): the known keys get typed fields; the value holds the
   * validation problems of the saved file. Null for every other note.
   */
  protected readonly script = signal<readonly ScriptIssue[] | null>(null);
  @Input() set scriptIssues(value: readonly ScriptIssue[] | null) {
    this.script.set(value);
  }
  protected readonly inEditor = computed(() => this.source() !== null && !this.panel());

  private readonly doc = inject(DocumentService);
  private readonly settings = inject(SettingsService);

  protected readonly display = computed(() =>
    this.panel() ? "expanded" : this.settings.propertiesDisplay(),
  );
  protected readonly summary = computed(() => propertiesSummary(this.props()));
  protected readonly toggle = (): void => this.settings.foldProperties();

  protected readonly types = newPropertyTypes();
  protected readonly adding = signal(false);
  protected readonly newType = signal<PropertyType>("text");
  /** The name typed for the new property belongs to a property already. */
  protected readonly nameTaken = signal(false);
  protected readonly parsed = computed(() => splitFrontmatter(this.source() ?? this.doc.content()));
  protected readonly props = computed(() => toProperties(this.parsed().data));
  /** The properties with a generic field: all but the typed ones of a script. */
  protected readonly generic = computed(() =>
    this.script() === null ? this.props() : this.props().filter((p) => !isScriptKey(p.key)),
  );
  /** Where each validation problem shows: at its field, else above the panel. */
  protected readonly problems = computed(() =>
    placeIssues(
      this.script() ?? [],
      // Unreadable frontmatter shows no field.
      this.parsed().error ? [] : [...SCRIPT_KEYS, ...this.generic().map((p) => p.key)],
    ),
  );
  private readonly tagIndex = signal<string[]>([]);
  private readonly aliasIndex = signal<string[]>([]);

  protected nameLabel(key: string): string {
    return $localize`:Label of the name field of a property@@properties.name.aria:Name of property ${key}:key:`;
  }
  protected moveLabel(key: string, direction: -1 | 1): string {
    return direction < 0
      ? $localize`:@@properties.moveUp.aria:Move property ${key}:key: up`
      : $localize`:@@properties.moveDown.aria:Move property ${key}:key: down`;
  }
  protected removeLabel(key: string): string {
    return $localize`:@@properties.remove.aria:Remove property ${key}:key:`;
  }
  protected removeChipLabel(text: string): string {
    return $localize`:Label of the button that removes a value of a list property@@properties.chip.remove.aria:Remove ${text}:text:`;
  }
  protected addToLabel(key: string): string {
    return $localize`:Label of the field that adds a value to a list property@@properties.chip.add.aria:Add to ${key}:key:`;
  }

  protected readonly isDateOnly = isDateOnly;
  protected readonly chipList = chipsOf;
  protected readonly chipsEditable = chipsEditable;
  protected readonly isObject = (v: unknown): boolean =>
    typeof v === "object" && v !== null && !Array.isArray(v);
  protected readonly json = (v: unknown): string => JSON.stringify(v);

  /** The index values to complete from: vault tags for `tags`, the aliases of the notes for `aliases`. */
  protected suggestionsFor(key: string): string[] {
    return /^tags?$/i.test(key) ? this.tagIndex() : this.aliasIndex();
  }

  /** The panel and the block of the live preview can be on screen together: their ids differ. */
  protected suggestId(key: string): string {
    return `${this.panel() ? "panel-suggest-" : "suggest-"}${key}`;
  }

  protected suggest(source: readonly string[], p: Property): string[] {
    return chipSuggestions(source, "", listItems(p.value));
  }

  protected async loadSuggestions(): Promise<void> {
    const [tags, notes] = await Promise.all([
      backend.tags().catch(() => []),
      backend.notes().catch(() => []),
    ]);
    this.tagIndex.set(tags.map((t) => t.tag));
    this.aliasIndex.set([...new Set(notes.flatMap((n) => n.aliases))].sort());
  }

  protected set(key: string, value: unknown): Promise<boolean> {
    return this.apply({ kind: "set", key, value });
  }

  protected setNumber(key: string, input: HTMLInputElement): Promise<boolean> {
    const n = parseNumber(input.value);
    if (n === null) {
      const old = this.props().find((p) => p.key === key)?.value;
      input.value = typeof old === "number" || typeof old === "string" ? String(old) : "";
      return Promise.resolve(false);
    }
    return this.set(key, n);
  }

  protected async rename(from: string, input: HTMLInputElement): Promise<void> {
    const to = input.value.trim();
    if (!to || to === from) {
      input.value = from;
      return;
    }
    if (!(await this.apply({ kind: "rename", from, to }))) input.value = from;
  }

  protected move(key: string, direction: -1 | 1): Promise<boolean> {
    return this.apply({ kind: "move", key, direction });
  }

  protected remove(key: string): Promise<boolean> {
    return this.apply({ kind: "remove", key });
  }

  // The other items are written back as stored: a number stays a number, its line stays.
  protected addChip(p: Property, input: HTMLInputElement): Promise<boolean> | void {
    const text = chipText(p.key, input.value);
    input.value = "";
    if (!chipsEditable(p.value)) return;
    const items = listItems(p.value);
    if (!text || items.some((i) => i.toLowerCase() === text.toLowerCase())) return;
    return this.apply({ kind: "set", key: p.key, value: [...storedItems(p.value), text] });
  }

  /** Removes the stored item at `index` (`Chip.index`). */
  protected removeChip(p: Property, index: number): Promise<boolean> {
    if (!chipsEditable(p.value)) return Promise.resolve(false);
    return this.apply({
      kind: "set",
      key: p.key,
      value: storedItems(p.value).filter((_, i) => i !== index),
    });
  }

  protected onChipKey(event: KeyboardEvent, p: Property): void {
    const input = event.target as HTMLInputElement;
    if (event.key === "," || (event.key === "Enter" && input.value.trim())) {
      event.preventDefault();
      void this.addChip(p, input);
    } else if (event.key === "Backspace" && !input.value) {
      const last = chipsOf(p.value).at(-1);
      if (last) void this.removeChip(p, last.index);
    }
  }

  protected startAdding(): void {
    this.newType.set("text");
    this.nameTaken.set(false);
    this.adding.set(true);
  }

  protected async add(name: HTMLInputElement): Promise<void> {
    const key = name.value.trim();
    if (!key) return;
    if (this.props().some((p) => p.key === key)) {
      this.nameTaken.set(true);
      this.failed.emit(
        $localize`:@@properties.add.exists:The property "${key}:key:" already exists.`,
      );
      return;
    }
    const value = initialValue(this.newType(), today());
    if (await this.apply({ kind: "set", key, value })) this.adding.set(false);
  }

  /** Writes the change into the note; false (and an error) when the note could not be changed. */
  protected async apply(edit: PropertyEdit): Promise<boolean> {
    const local = this.source();
    const path = this.doc.path();
    if (local === null && !path) return false;
    const text = local ?? this.doc.content();
    try {
      const next = editFrontmatter(text, edit);
      if (local !== null) {
        if (next !== text) this.edited.emit(next);
        return true;
      }
      if (!path) return false;
      // Only over the text the edit was made from: a change made meanwhile stays (#1665).
      if (next !== text) await this.doc.writeOver(path, text, next);
      return true;
    } catch (err) {
      this.failed.emit(commandErrorMessage(err));
      return false;
    }
  }
}
