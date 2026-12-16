import { Component, Input, computed, inject, type WritableSignal } from "@angular/core";
import { HxBadge, HxButton, HxDivider } from "@gravionlabs/helix-ui";

import { DEFAULT_CHOICE, GraphService, type GraphChoice } from "../../core/graph/graph.service";

let nextId = 0;

/**
 * *Filters* in the header of the Graph tab: opens and closes the filter panel and says how many
 * filters differ from the defaults (#1518).
 */
@Component({
  selector: "app-graph-filters-toggle",
  imports: [HxBadge, HxButton, HxDivider],
  templateUrl: "./graph-filters-toggle.component.html",
  styles: `
    :host {
      display: contents;
    }

    svg {
      width: var(--h-icon-size);
      height: var(--h-icon-size);
      fill: none;
      stroke: currentColor;
      stroke-width: 1.8;
      stroke-linecap: round;
      stroke-linejoin: round;
    }
  `,
})
export class GraphFiltersToggleComponent {
  private readonly service = inject(GraphService);

  // A decorator input: the specs of the Graph tab compile with JIT, which does not see signal inputs.
  @Input({ required: true }) choice!: WritableSignal<GraphChoice>;

  protected readonly countId = `graph-filters-count-${nextId++}`;

  protected readonly active = computed(() => {
    const filter = this.service.filterOf(this.choice());
    const defaults = this.service.filterOf(DEFAULT_CHOICE);
    return [
      filter.query.trim() !== "",
      filter.folder !== defaults.folder,
      filter.hidden.length > 0,
      filter.tag !== defaults.tag,
      filter.minLinks !== defaults.minLinks,
      filter.orphans !== defaults.orphans,
      filter.attachments !== defaults.attachments,
      filter.unresolved !== defaults.unresolved,
    ].filter(Boolean).length;
  });

  protected toggle(): void {
    this.choice.update((choice) => ({ ...choice, panel: !choice.panel }));
  }
}
