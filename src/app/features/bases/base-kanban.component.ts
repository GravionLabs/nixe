import { NgTemplateOutlet } from "@angular/common";
import {
  Component,
  DestroyRef,
  EventEmitter,
  Injector,
  Input,
  Output,
  ViewChild,
  afterNextRender,
  inject,
  signal,
  viewChild,
} from "@angular/core";
import type { ElementRef } from "@angular/core";
import type { HxMenuItem } from "@gravionlabs/helix-ui";
import { HxButton, HxListbox, HxMenu, HxPopover } from "@gravionlabs/helix-ui";

import type { BaseKanban } from "../../core/file/backend";
import { BaseCardComponent } from "./base-card.component";
import { BaseCardDrag } from "./base-card-drag";
import type { BaseCardMoves } from "./base-card-moves";
import type { BaseCovers } from "./base-covers";
import type { BaseGroupPicker } from "./base-group-picker";
import { kanbanColumns, type KanbanColumn } from "./base-kanban";
import type { ViewRow } from "./base-rows";
import { baseText } from "./base-texts";

/** The board of a base: one column of cards per group. */
@Component({
  selector: "app-base-kanban",
  imports: [BaseCardComponent, HxButton, HxListbox, HxMenu, HxPopover, NgTemplateOutlet],
  templateUrl: "./base-kanban.component.html",
  styleUrl: "./base-kanban.component.css",
  host: { "[class.dragging]": "drag.dragged() !== null" },
})
export class BaseKanbanComponent {
  @Input({ required: true }) kanban!: BaseKanban;
  @Input({ required: true }) set rows(rows: ViewRow[]) {
    this.shownRows = rows;
    this.update();
  }
  /** The headers of the columns of the view, in their order. */
  @Input({ required: true }) set labels(labels: string[]) {
    this.headers = labels;
    this.update();
  }
  /** Whether the view groups its rows; without it there is nothing to make columns of. */
  @Input({ required: true }) grouped!: boolean;
  /** Whether **Edit base** is offered: in the tab of a `.base` file. */
  @Input() canEdit = false;
  /** The label of the property the view groups by; null when it groups by none. */
  @Input() groupLabel: string | null = null;
  /** **Group by**: null in a note, where the view cannot be changed. */
  @Input() groupPicker: BaseGroupPicker | null = null;
  /** The name of the base: the label of the region. */
  @Input({ required: true }) name!: string;
  @Input({ required: true }) covers!: BaseCovers;
  /** Moves a card to another column. */
  @Input({ required: true }) moves!: BaseCardMoves;
  /** A file of the vault was chosen, relative to it. */
  @Output() readonly opened = new EventEmitter<string>();
  /** An address outside the app was chosen. */
  @Output() readonly openedUrl = new EventEmitter<string>();
  @Output() readonly editBase = new EventEmitter<void>();

  private readonly injector = inject(Injector);
  private readonly board = viewChild<ElementRef<HTMLElement>>("board");
  protected readonly text = baseText;
  protected readonly drag = new BaseCardDrag(
    () => this.board()?.nativeElement ?? null,
    (path) => this.moves.columnOf(path),
    (path, column) => {
      const target = this.moves.targets(path).find(({ key }) => key === column);
      if (target) void this.moves.move(path, target);
    },
  );
  /** The entries of the menu of the card it was opened for. */
  protected readonly menuItems = signal<HxMenuItem[]>([]);

  private shownRows: ViewRow[] = [];
  private headers: string[] = [];
  protected columns: KanbanColumn[] = [];
  /** The label of the only column of a view without groups. */
  protected readonly allCards = $localize`:@@base.kanban.allCards:All cards`;
  protected readonly groupText = $localize`:@@base.kanban.groupBy:Group by`;
  protected readonly filterText = $localize`:@@base.column.filter:Filter`;
  protected readonly noPropertiesText = $localize`:@@base.kanban.noProperties:No properties`;

  /** The template of the button does not see the references of the view. */
  @ViewChild("groupPopover") private groupPopover!: HxPopover;

  constructor() {
    inject(DestroyRef).onDestroy(() => this.drag.cancel());
  }

  /** A press on a card that can be moved may become a drag. */
  protected press(event: PointerEvent, row: ViewRow): void {
    if (this.moves.movable(row.path)) this.drag.press(event, row);
  }

  /** The **…** button of a card. */
  protected openMenu(event: Event, path: string, menu: HxMenu): void {
    this.fillMenu(path);
    menu.toggle(event);
  }

  /** A right click on a card opens its menu there. */
  protected contextMenu(event: MouseEvent, path: string, menu: HxMenu): void {
    if (!this.moves.movable(path)) return;
    event.preventDefault();
    this.fillMenu(path);
    const opener = event.target as Element | null;
    menu.showAt({ x: event.clientX, y: event.clientY }, this.menuButton(path), opener);
  }

  /** The menu key (or Shift+F10) on a card opens its menu. */
  protected menuKey(event: KeyboardEvent, path: string, menu: HxMenu): void {
    if (event.key !== "ContextMenu" && !(event.shiftKey && event.key === "F10")) return;
    if (!this.moves.movable(path)) return;
    event.preventDefault();
    this.fillMenu(path);
    const button = this.menuButton(path);
    const rect = (button ?? (event.currentTarget as HTMLElement)).getBoundingClientRect();
    menu.showAt({ x: rect.left, y: rect.bottom }, button);
  }

  private fillMenu(path: string): void {
    const items = this.moves.targets(path).map((target) => ({
      label: target.name,
      command: () => {
        void this.moves.move(path, target);
        // The card is drawn anew in its column: the keyboard goes on from there.
        afterNextRender(() => this.menuButton(path)?.focus(), { injector: this.injector });
      },
    }));
    this.menuItems.set([{ label: baseText.moveTo(), items }]);
  }

  private menuButton(path: string): HTMLElement | null {
    const cards = this.board()?.nativeElement.querySelectorAll<HTMLElement>("[data-card]") ?? [];
    const card = [...cards].find((c) => c.dataset["card"] === path);
    return card?.querySelector<HTMLElement>(".card-menu") ?? null;
  }

  protected groupByText(label: string): string {
    return $localize`:@@base.kanban.groupByNamed:Group by: ${label}:property:`;
  }

  protected openGroups(event: Event): void {
    void this.groupPicker?.open(event, this.groupPopover);
  }

  private update(): void {
    this.columns = kanbanColumns(this.shownRows, this.headers);
  }
}
