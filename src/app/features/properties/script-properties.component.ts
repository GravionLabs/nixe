import { Component, EventEmitter, Input, Output, computed, signal } from "@angular/core";
import { HxButton, HxField, HxInput, HxSelect, HxTooltip } from "@gravionlabs/helix-ui";

import type { PropertyEdit } from "../../core/markdown/frontmatter-edit";
import { triggerLabel } from "../../core/scripts/scripts-core";
import {
  DEFAULT_HARNESS,
  HARNESSES,
  TARGETS,
  asMapping,
  needsPath,
  withPath,
  withTarget,
} from "../../core/scripts/script-fields";

type ListKey = "tools" | "inputs" | "triggers";

/** One list field: its entries, or the value as written when it has another shape. */
interface ListField {
  key: ListKey;
  label: string;
  placeholder: string;
  /** Null: the value is no list (no mapping for `inputs`) and is shown read-only. */
  items: string[] | null;
  raw: string;
}

/** A value of the frontmatter as the text of a field; a nested one as JSON. */
function asText(value: unknown): string {
  if (typeof value === "string") return value;
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  return value === undefined || value === null ? "" : JSON.stringify(value);
}

/**
 * The typed fields of the known frontmatter keys of an agent script (#298). It only says what
 * changes; the properties component writes it.
 */
@Component({
  selector: "app-script-properties",
  templateUrl: "./script-properties.component.html",
  styleUrl: "./script-properties.component.css",
  imports: [HxButton, HxField, HxInput, HxSelect, HxTooltip],
})
export class ScriptPropertiesComponent {
  // `@Input` and `@Output` (not `input()`) so the bindings also work in the JIT-compiled tests.
  /** The frontmatter of the note. */
  protected readonly values = signal<Record<string, unknown>>({});
  @Input() set data(value: Record<string, unknown>) {
    this.values.set(value);
  }
  /** The validation problems per key. */
  protected readonly problems = signal(new Map<string, string[]>());
  @Input() set errors(value: Map<string, string[]>) {
    this.problems.set(value);
  }
  @Output() readonly edit = new EventEmitter<PropertyEdit>();

  protected readonly harness = computed(() => asText(this.values()["harness"]) || DEFAULT_HARNESS);
  /** A harness of the user config of the runner stays selectable. */
  protected readonly harnesses = computed(() => [...new Set([...HARNESSES, this.harness()])]);
  protected readonly model = computed(() => asText(this.values()["model"]));
  protected readonly target = computed(
    () => asText(asMapping(this.values()["output"])?.["target"]) || "show",
  );
  protected readonly targets = computed(() => [...new Set<string>([...TARGETS, this.target()])]);
  protected readonly path = computed(() => asText(asMapping(this.values()["output"])?.["path"]));
  protected readonly hasPath = computed(() => needsPath(this.target()));

  protected readonly lists = computed<ListField[]>(() => {
    const field = (
      key: ListKey,
      label: string,
      placeholder: string,
      items: string[] | null,
    ): ListField => ({
      key,
      label,
      placeholder,
      items,
      raw: asText(this.values()[key]),
    });
    const { tools, inputs, triggers } = this.values();
    const list = (value: unknown, label: (item: unknown) => string): string[] | null =>
      value === undefined || value === null ? [] : Array.isArray(value) ? value.map(label) : null;
    const names =
      inputs === undefined || inputs === null
        ? []
        : asMapping(inputs) && Object.keys(asMapping(inputs)!);
    return [
      field(
        "tools",
        $localize`:Field of an agent script, the tools it may use@@properties.script.tools.label:Tools`,
        $localize`:@@properties.script.tools.placeholder:Add a tool…`,
        list(tools, (t) => asText(t)),
      ),
      field(
        "inputs",
        $localize`:Field of an agent script, the inputs it asks for@@properties.script.inputs.label:Inputs`,
        $localize`:@@properties.script.inputs.placeholder:Add an input…`,
        names,
      ),
      field(
        "triggers",
        $localize`:Field of an agent script, what starts it@@properties.script.triggers.label:Triggers`,
        $localize`:@@properties.script.triggers.placeholder:Add a watched folder…`,
        list(triggers, triggerLabel),
      ),
    ];
  });

  protected removeLabel(item: string, key: string): string {
    return $localize`:Label of the button that removes an entry of a script list@@properties.script.item.remove.aria:Remove ${item}:item: from ${key}:key:`;
  }

  /** The validation problems of a key as the error of its field. */
  protected message(key: string): string | null {
    return this.problems().get(key)?.join("; ") ?? null;
  }

  protected setHarness(value: string): void {
    if (value !== this.harness()) this.edit.emit({ kind: "set", key: "harness", value });
  }

  protected setModel(field: HTMLInputElement): void {
    const value = field.value.trim();
    // The runner refuses an empty model: the key goes.
    this.edit.emit(value ? { kind: "set", key: "model", value } : { kind: "remove", key: "model" });
  }

  protected setTarget(target: string): void {
    if (target !== this.target()) this.edit.emit(withTarget(this.values()["output"], target));
  }

  protected setPath(field: HTMLInputElement): void {
    this.edit.emit(withPath(this.values()["output"], field.value.trim()));
  }

  protected add(key: ListKey, field: HTMLInputElement): void {
    const text = field.value.trim();
    field.value = "";
    if (!text) return;
    const old = this.values()[key];
    if (key === "inputs") {
      const inputs = asMapping(old) ?? {};
      if (!Object.hasOwn(inputs, text))
        this.edit.emit({ kind: "set", key, value: { ...inputs, [text]: {} } });
      return;
    }
    const items: unknown[] = Array.isArray(old) ? old : [];
    if (key === "tools") {
      if (!items.includes(text)) this.edit.emit({ kind: "set", key, value: [...items, text] });
      return;
    }
    this.edit.emit({ kind: "set", key, value: [...items, { watch: text }] });
  }

  protected removeItem(key: ListKey, index: number): void {
    const old = this.values()[key];
    if (key === "inputs") {
      const entries = Object.entries(asMapping(old) ?? {}).filter((_, i) => i !== index);
      this.edit.emit(
        entries.length
          ? { kind: "set", key, value: Object.fromEntries(entries) }
          : { kind: "remove", key },
      );
      return;
    }
    const items = (Array.isArray(old) ? old : []).filter((_, i) => i !== index);
    // `tools: []` says "no tool"; an empty list of triggers says nothing.
    this.edit.emit(
      items.length || key === "tools"
        ? { kind: "set", key, value: items }
        : { kind: "remove", key },
    );
  }
}
