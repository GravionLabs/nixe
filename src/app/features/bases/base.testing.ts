import { TestBed } from "@angular/core/testing";

import { BaseCardsComponent } from "./base-cards.component";
import { BaseCellComponent } from "./base-cell.component";
import { BaseFilterBarComponent } from "./base-filter-bar.component";
import { BaseSourceComponent } from "./base-source.component";
import { BaseValueComponent } from "./base-value.component";
import { BaseComponent } from "./base.component";

/**
 * JIT resolves no `styleUrl`: takes the styles from the components of a base (Vitest inlines their
 * templates, `vitest.config.ts`). Call it after `configureTestingModule`, before the first component
 * is created.
 */
export function overrideBaseComponents(): void {
  for (const component of [
    BaseComponent,
    BaseCardsComponent,
    BaseCellComponent,
    BaseFilterBarComponent,
    BaseSourceComponent,
    BaseValueComponent,
  ]) {
    TestBed.overrideComponent(component, { set: { styleUrl: undefined } });
  }
}
