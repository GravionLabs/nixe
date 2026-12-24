import {
  Component,
  ElementRef,
  EventEmitter,
  Injector,
  Output,
  afterNextRender,
  computed,
  inject,
} from "@angular/core";
import { HxButton, HxTooltip } from "@gravionlabs/helix-ui";

import { TERMINAL_ICON_PATHS } from "../../core/terminal/terminal-icons";
import { TerminalService } from "../../core/terminal/terminal.service";

/**
 * The tabs of the terminal panel in the tab pattern (#1868): one tab stop, the arrows, Home and End
 * show another tab, Delete closes it.
 */
@Component({
  selector: "app-terminal-tabs",
  imports: [HxButton, HxTooltip],
  templateUrl: "./terminal-tabs.component.html",
  styleUrl: "./terminal-tabs.component.css",
  host: { "[style.grid-template-columns]": "columns()" },
})
export class TerminalTabsComponent {
  protected readonly terminal = inject(TerminalService);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly injector = inject(Injector);

  /** A tab was clicked, also by Enter or Space. */
  @Output() readonly picked = new EventEmitter<number>();
  /** The keyboard moves to this tab; the focus stays in the tab list. */
  @Output() readonly moved = new EventEmitter<number>();

  /** A column for the title and one for the × of each tab. */
  protected readonly columns = computed(() => `repeat(${this.terminal.tabs().length}, auto auto)`);

  protected closeLabel(title: string): string {
    return $localize`:@@terminal.closeTab:Close ${title}:title:`;
  }

  /** The path data of an icon of a tab, `[]` for a name without an icon. */
  protected iconPaths(name: string): readonly string[] {
    return TERMINAL_ICON_PATHS[name] ?? [];
  }

  protected onClick(key: number): void {
    this.terminal.selectTab(key);
    this.picked.emit(key);
  }

  protected onKey(event: KeyboardEvent, index: number): void {
    if (event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return;
    const keys = this.terminal.tabs().map((t) => t.key);
    const count = keys.length;
    if (event.key === "Delete") {
      event.preventDefault();
      this.closeByKeyboard(keys[index]);
      return;
    }
    const target = new Map([
      ["ArrowRight", (index + 1) % count],
      ["ArrowLeft", (index + count - 1) % count],
      ["Home", 0],
      ["End", count - 1],
    ]).get(event.key);
    if (target === undefined) return;
    event.preventDefault();
    const key = keys[target];
    // The panel follows changes only, so only then is there a focus to hold back.
    if (key !== this.terminal.activeKey()) this.moved.emit(key);
    this.terminal.selectTab(key);
    this.tabButton(key)?.focus();
  }

  /** The × of a tab. A click of a pointer (`detail`) leaves the focus where it is. */
  protected onClose(event: MouseEvent, key: number): void {
    if (event.detail === 0) this.closeByKeyboard(key);
    else this.terminal.closeTab(key);
  }

  /** Closes a tab and moves to the next one; without one the panel gives the focus to the note. */
  private closeByKeyboard(key: number): void {
    const index = this.terminal.tabs().findIndex((t) => t.key === key);
    this.terminal.closeTab(key);
    const rest = this.terminal.tabs();
    const next = rest[Math.min(index, rest.length - 1)];
    if (!next) return;
    // The closed tab changed the tabs, also when the next one was active already.
    this.moved.emit(next.key);
    this.terminal.selectTab(next.key);
    afterNextRender(() => this.tabButton(next.key)?.focus(), { injector: this.injector });
  }

  private tabButton(key: number): HTMLElement | null {
    return this.host.nativeElement.querySelector<HTMLElement>(`#terminal-tab-${key}`);
  }
}
