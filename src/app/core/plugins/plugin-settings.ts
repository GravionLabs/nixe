import { signal } from "@angular/core";
import type { HxSettingItem } from "@gravionlabs/helix-desktop";

/** The part of a `PluginSettingTab` the host reads. */
export interface PluginSettingTabLike {
  display(): unknown;
  hide?(): unknown;
}

/** The members of a tab that are mapped; the rest is a stub. */
type Report = (api: string) => void;

/** The tooltip a plugin gave the row of `item`; the helix item has no field of its own for it. */
export function tooltipOf(item: HxSettingItem): string | undefined {
  return (item as { tooltip?: string }).tooltip;
}

/** What one `Setting` collected. */
interface Row {
  name: string;
  desc: string;
  tooltip: string;
  controls: Control[];
}

/** A control a plugin adds to a `Setting`, read by the settings page. */
interface Control {
  readonly tooltip: string;
  item(id: string, label: string, description: string): HxSettingItem;
}

/**
 * `target`, whose missing members report their path and answer with the object itself, so that a
 * chain like `setName().setHeading().setDesc()` goes on.
 */
function chained<T extends object>(target: T, path: string, report: Report): T {
  return new Proxy(target, {
    get(object, key, receiver): unknown {
      if (typeof key === "symbol" || key === "then" || key in object)
        return Reflect.get(object, key, receiver);
      report(`${path}.${key}`);
      return () => receiver;
    },
  });
}

/**
 * An element that takes any DOM call and answers with itself (`createEl`, `addClass`, `appendChild`,
 * a read of `inputEl`): the page of a tab is built from items, not from elements, so what a plugin
 * puts into the DOM is dropped. `own` are members that do something.
 */
// oxlint-disable-next-line typescript/no-explicit-any -- a plugin calls any DOM member of it
export function domSink(own: Record<string, unknown> = {}): any {
  const sink: object = new Proxy(function () {}, {
    get(_target, key): unknown {
      if (key in own) return own[key as string];
      // `then` stays missing so that `await` does not take it for a promise.
      if (key === "then") return undefined;
      if (key === "toString" || key === "valueOf" || key === Symbol.toPrimitive) return () => "";
      if (typeof key === "symbol") return undefined;
      return sink;
    },
    apply: () => sink,
  });
  return sink;
}

/**
 * The classes `PluginSettingTab` and `Setting` of the `obsidian` module for one plugin. A `Setting`
 * builds no DOM: its name, description and controls become items of the settings registry
 * (docs/plugins.md). The tab shows them as a section of the plugin's page.
 */
export function createSettingsApi(report: Report) {
  /** The rows each container collected; a container is the `containerEl` of a tab. */
  const rows = new WeakMap<object, Row[]>();
  /** Bumped by a change of a control, so that the page reads its value again. */
  const changed = signal(0);

  class PluginSettingTab implements PluginSettingTabLike {
    readonly containerEl: object;

    constructor(
      readonly app: object,
      readonly plugin: object,
    ) {
      const own: Row[] = [];
      const containerEl = domSink({ empty: () => (own.length = 0) });
      rows.set(containerEl, own);
      this.containerEl = containerEl;
    }

    display(): unknown {
      return undefined;
    }

    hide(): unknown {
      return undefined;
    }
  }

  class Setting {
    private readonly row: Row = { name: "", desc: "", tooltip: "", controls: [] };

    /** The elements of the row; a plugin reads them to add to them, which is dropped. */
    readonly settingEl = domSink();
    readonly infoEl = domSink();
    readonly nameEl = domSink();
    readonly descEl = domSink();
    readonly controlEl = domSink();

    constructor(containerEl: object) {
      rows.get(containerEl)?.push(this.row);
      return chained(this, "Setting", report);
    }

    setClass(): this {
      return this;
    }

    /** Runs `callback` with the setting; a callback that needs a real DOM does not stop the tab. */
    // oxlint-disable-next-line unicorn/no-thenable -- `Setting.then` is part of the Obsidian API
    then(callback: (setting: this) => unknown): this {
      try {
        callback(this);
      } catch (err) {
        report(`Setting.then: ${err instanceof Error ? err.message : String(err)}`);
      }
      return this;
    }

    setName(name: string | DocumentFragment): this {
      this.row.name = text(name);
      return this;
    }

    setDesc(desc: string | DocumentFragment): this {
      this.row.desc = text(desc);
      return this;
    }

    /** Shown on the name of the row. */
    setTooltip(tooltip: string): this {
      this.row.tooltip = tooltip;
      return this;
    }

    addText(callback: (component: TextComponent) => unknown): this {
      return this.add(new TextComponent(), callback);
    }

    addToggle(callback: (component: ToggleComponent) => unknown): this {
      return this.add(new ToggleComponent(), callback);
    }

    addDropdown(callback: (component: DropdownComponent) => unknown): this {
      return this.add(new DropdownComponent(), callback);
    }

    addSlider(callback: (component: SliderComponent) => unknown): this {
      return this.add(new SliderComponent(), callback);
    }

    addButton(callback: (component: ButtonComponent) => unknown): this {
      return this.add(new ButtonComponent(), callback);
    }

    private add<T extends Control>(component: T, callback: (component: T) => unknown): this {
      callback(chained(component, component.constructor.name, report));
      this.row.controls.push(component);
      return this;
    }
  }

  abstract class ValueComponent<T> {
    tooltip = "";
    protected value: T;
    protected handler: ((value: T) => unknown) | null = null;
    protected off = false;

    constructor(initial: T) {
      this.value = initial;
    }

    /** The tooltip of a control shows on the name of its row, as that of the row does. */
    setTooltip(tooltip: string): this {
      this.tooltip = tooltip;
      return this;
    }

    getValue(): T {
      return this.value;
    }

    setValue(value: T): this {
      this.value = value;
      return this;
    }

    onChange(handler: (value: T) => unknown): this {
      this.handler = handler;
      return this;
    }

    setDisabled(disabled: boolean): this {
      this.off = disabled;
      return this;
    }

    /** What the page does with a value the user entered: keeps it, then tells the plugin. */
    protected commit(value: T): void | Promise<void> {
      this.value = value;
      changed.update((n) => n + 1);
      return this.handler?.(value) as void | Promise<void>;
    }

    protected read(): T {
      changed();
      return this.value;
    }
  }

  class TextComponent extends ValueComponent<string> implements Control {
    private placeholder: string | undefined;

    /** The input; a plugin that builds its own row reads its `value`, which is the text, a string. */
    // oxlint-disable-next-line typescript/no-explicit-any -- a domSink, any DOM member
    readonly inputEl: any;

    constructor(_containerEl?: object) {
      super("");
      const read = (): string => this.value;
      this.inputEl = domSink({
        get value(): string {
          return read();
        },
      });
    }

    setPlaceholder(placeholder: string): this {
      this.placeholder = placeholder;
      return this;
    }

    item(id: string, label: string, description: string): HxSettingItem {
      return {
        kind: "text",
        id,
        label,
        description,
        placeholder: this.placeholder,
        disabled: () => this.off,
        get: () => this.read(),
        set: (v) => this.commit(v),
      };
    }
  }

  class ToggleComponent extends ValueComponent<boolean> implements Control {
    constructor() {
      super(false);
    }

    item(id: string, label: string, description: string): HxSettingItem {
      return {
        kind: "toggle",
        id,
        label,
        description,
        disabled: () => this.off,
        get: () => this.read(),
        set: (v) => this.commit(v),
      };
    }
  }

  class DropdownComponent extends ValueComponent<string> implements Control {
    private readonly options: { value: string; label: string }[] = [];

    constructor() {
      super("");
    }

    addOption(value: string, label: string): this {
      this.options.push({ value, label });
      return this;
    }

    addOptions(options: Record<string, string>): this {
      for (const [value, label] of Object.entries(options)) this.addOption(value, label);
      return this;
    }

    item(id: string, label: string, description: string): HxSettingItem {
      return {
        kind: "select",
        id,
        label,
        description,
        options: this.options,
        disabled: () => this.off,
        get: () => this.read(),
        set: (v) => this.commit(v),
      };
    }
  }

  class SliderComponent extends ValueComponent<number> implements Control {
    private min = 0;
    private max = 100;
    private step = 1;

    constructor() {
      super(0);
    }

    setLimits(min: number | null, max: number | null, step: number | "any"): this {
      if (min !== null) this.min = min;
      if (max !== null) this.max = max;
      if (step !== "any") this.step = step;
      return this;
    }

    /** The number field shows the value; there is no tooltip to turn on. */
    setDynamicTooltip(): this {
      return this;
    }

    item(id: string, label: string, description: string): HxSettingItem {
      return {
        kind: "number",
        id,
        label,
        description,
        min: this.min,
        max: this.max,
        step: this.step,
        disabled: () => this.off,
        get: () => this.read(),
        set: (v) => this.commit(v),
      };
    }
  }

  class ButtonComponent implements Control {
    tooltip = "";
    private label = "";
    private click: (() => unknown) | null = null;
    private severity: "primary" | "danger" | undefined;
    private off = false;

    setTooltip(tooltip: string): this {
      this.tooltip = tooltip;
      return this;
    }

    setButtonText(label: string): this {
      this.label = label;
      return this;
    }

    setCta(): this {
      this.severity = "primary";
      return this;
    }

    setWarning(): this {
      this.severity = "danger";
      return this;
    }

    onClick(handler: () => unknown): this {
      this.click = handler;
      return this;
    }

    setDisabled(disabled: boolean): this {
      this.off = disabled;
      return this;
    }

    item(id: string, label: string, description: string): HxSettingItem {
      return {
        kind: "action",
        id,
        label,
        description,
        buttonLabel: this.label || label,
        severity: this.severity,
        disabled: () => this.off,
        run: async () => {
          await this.click?.();
        },
      };
    }
  }

  /**
   * The items a tab shows: runs its `display` and turns what it added to its `containerEl` into
   * items. A tab whose `display` throws shows `failed`.
   */
  function itemsOf(tab: PluginSettingTabLike, failed: (err: unknown) => HxSettingItem) {
    const container = (tab as { containerEl?: object }).containerEl;
    const own = container ? rows.get(container) : undefined;
    if (own) own.length = 0;
    try {
      tab.display();
    } catch (err) {
      // What was built before the error still shows: a tab that needs a real DOM late in its
      // display (a color picker, a sortable list) keeps its first controls.
      if (!own?.some((row) => row.controls.length)) return [failed(err)];
      report(`PluginSettingTab.display: ${err instanceof Error ? err.message : String(err)}`);
    }
    const items: HxSettingItem[] = [];
    own?.forEach((row, r) =>
      row.controls.forEach((control, c) => {
        const item = control.item(`row-${r}-${c}`, row.name, row.desc);
        const tooltip = row.tooltip || control.tooltip;
        // Assigned to the item itself: its getters stay.
        items.push(tooltip ? Object.assign(item, { tooltip }) : item);
      }),
    );
    return items;
  }

  return { PluginSettingTab, Setting, TextComponent, itemsOf };
}

function text(value: string | DocumentFragment): string {
  return typeof value === "string" ? value : (value?.textContent ?? "");
}
