import { Directive, ElementRef, inject, Input, type OnChanges } from "@angular/core";

/**
 * States on the row of the cell whether it is selected (#1847): a cell of a table must not carry
 * `aria-selected`, and `hx-data-table` renders the row itself.
 */
@Directive({ selector: "td[appSelectedRow]" })
export class SelectedRowDirective implements OnChanges {
  // A decorator, not a signal input: the JIT-compiled specs support only that.
  @Input({ alias: "appSelectedRow", required: true }) selected = false;

  private readonly cell = inject<ElementRef<HTMLTableCellElement>>(ElementRef).nativeElement;

  ngOnChanges(): void {
    this.cell.parentElement?.setAttribute("aria-selected", String(this.selected));
  }
}

/** The link of the table row an event happened in. */
export function linkPathOfRow(event: Event): string | undefined {
  const row = (event.target as Element).closest("tr");
  return row?.querySelector<HTMLElement>("[data-link-path]")?.dataset["linkPath"];
}
