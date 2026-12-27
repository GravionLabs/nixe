import { computed, signal } from "@angular/core";
import type { Signal } from "@angular/core";

import { backend } from "../../core/file/backend";
import { filtersText, readFilters } from "./base-filter";
import type { FilterCondition } from "./base-filter";
import type { FilterProperty } from "./base-filter-bar.component";
import type { BaseWriter } from "./base-writer";

/** **Filter** of the tab (#1017): what the filter bar shows and writes. */
export class BaseFiltering {
  /** The `filters` of the base and of the shown view as the file holds them; not in a note. */
  readonly filters = signal<{ base: unknown; view: unknown }>({
    base: undefined,
    view: undefined,
  });
  /** The conditions of the shown view; null when the filter bar cannot read its `filters`. */
  readonly conditions = computed(() => readFilters(this.filters().view));
  readonly viewText = computed(() => {
    const view = this.filters().view;
    return view === undefined || view === null ? "" : filtersText(view);
  });
  readonly baseText = computed(() => {
    const base = this.filters().base;
    return base === undefined || base === null ? null : filtersText(base);
  });
  readonly open = signal(false);
  /** The folders and tags of the vault the rows of the bar offer; loaded when it opens. */
  readonly folders = signal<string[]>([]);
  readonly tags = signal<string[]>([]);
  /** The properties of the notes the property rows of the bar offer; loaded when it opens. */
  readonly properties = signal<FilterProperty[]>([]);

  constructor(
    private readonly vaultRoot: () => string | null,
    private readonly active: Signal<number | null>,
    private readonly writer: BaseWriter,
  ) {}

  /** The values of a property the value field of a property row offers (#1030). */
  readonly propertyValues = (name: string): Promise<string[]> =>
    backend
      .propertyValues(name)
      .then((values) => values.map((v) => v.value))
      .catch(() => []);

  /** **Filter**: shows or hides the bar, and lists the folders, tags and properties of the vault. */
  async toggle(): Promise<void> {
    const open = !this.open();
    this.open.set(open);
    if (!open) return;
    const root = this.vaultRoot();
    // The command log has a failure already; the bar then offers what the rows name.
    const [folders, tags, properties] = await Promise.all([
      root === null ? [] : backend.listFolders(root).catch(() => []),
      backend.tags().catch(() => []),
      backend.properties().catch(() => []),
    ]);
    this.properties.set(properties.map((p) => ({ name: p.name, type: p.type })));
    this.folders.set(folders);
    this.tags.set(tags.map((t) => t.tag.replace(/^#/u, "")));
  }

  /** The rows of the bar changed: they are written as the `filters` of the shown view. */
  async set(conditions: FilterCondition[]): Promise<void> {
    await this.writer.apply({ kind: "setFilters", view: this.active() ?? 0, conditions });
  }
}
