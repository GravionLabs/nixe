import {
  Component,
  ElementRef,
  Injector,
  afterNextRender,
  computed,
  inject,
  input,
} from "@angular/core";
import { HxButton, HxMessageService, HxTooltip } from "@gravionlabs/helix-ui";

import type { ToolbarSetting } from "../../core/settings/setting-rows";
import { toolbarButtons } from "../../core/settings/toolbar-core";

type Action = "up" | "down" | "remove" | "add" | "reset";

/** The buttons of the toolbar in their settings row: add, remove, order and reset. */
@Component({
  selector: "app-toolbar-setting",
  templateUrl: "./toolbar-setting.component.html",
  styleUrl: "./toolbar-setting.component.css",
  imports: [HxButton, HxTooltip],
})
export class ToolbarSettingComponent {
  readonly item = input.required<ToolbarSetting>();

  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
  private readonly injector = inject(Injector);
  private readonly messages = inject(HxMessageService);

  /** The buttons of the toolbar, in their order. */
  protected readonly shown = computed(() =>
    toolbarButtons(this.item().ids(), this.item().commands()),
  );
  /** The commands with an icon that have no button yet, by title. */
  protected readonly others = computed(() => {
    const ids = new Set(this.item().ids());
    return this.item()
      .commands()
      .filter((c) => c.icon && !ids.has(c.id))
      .sort((a, b) => a.title.localeCompare(b.title));
  });

  protected upLabel(title: string): string {
    return $localize`:@@settings.toolbar.upLabel:Move ${title}:title: up`;
  }

  protected downLabel(title: string): string {
    return $localize`:@@settings.toolbar.downLabel:Move ${title}:title: down`;
  }

  protected removeLabel(title: string): string {
    return $localize`:@@settings.toolbar.removeLabel:Remove ${title}:title:`;
  }

  protected addLabel(title: string): string {
    return $localize`:@@settings.toolbar.addLabel:Add ${title}:title:`;
  }

  /**
   * Swaps the entry with its neighbour among the shown ones, so a stored id without a command does not cost a click.
   * The focus stays on the entry: on the same button, or on the other one where the entry reached an end.
   */
  protected move(id: string, step: -1 | 1): void {
    const shown = this.shown().map((c) => c.id);
    const other = shown[shown.indexOf(id) + step];
    if (other === undefined) return;
    this.item().set(
      this.item()
        .ids()
        .map((i) => (i === id ? other : i === other ? id : i)),
    );
    const same: Action = step < 0 ? "up" : "down";
    const opposite: Action = step < 0 ? "down" : "up";
    this.focusAfterRender(() => this.button(same, id) ?? this.button(opposite, id));
  }

  /** The focus goes to the entry that took the place of the removed one. */
  protected remove(id: string): void {
    const index = this.shown().findIndex((c) => c.id === id);
    this.item().set(
      this.item()
        .ids()
        .filter((i) => i !== id),
    );
    this.focusAfterRender(() => {
      const next = this.shown()[Math.min(index, this.shown().length - 1)];
      return next ? this.button("remove", next.id) : this.button("add");
    });
  }

  /** The focus goes to the next command that can be added. */
  protected add(id: string): void {
    const index = this.others().findIndex((c) => c.id === id);
    this.item().set([...this.item().ids(), id]);
    this.focusAfterRender(() => {
      const next = this.others()[Math.min(index, this.others().length - 1)];
      return next ? this.button("add", next.id) : this.button("reset");
    });
  }

  /** Restores the default at once; the toast brings the previous buttons back. */
  protected reset(): void {
    const item = this.item();
    const previous = [...item.ids()];
    item.reset();
    const next = item.ids();
    if (next.length === previous.length && next.every((id, i) => id === previous[i])) return;
    this.messages.add({
      severity: "info",
      summary: $localize`:@@settings.toolbar.resetDone:Toolbar buttons reset`,
      life: 8000,
      action: { label: $localize`:@@app.undo:Undo`, run: () => item.set(previous) },
    });
  }

  /** The enabled button of an action, of the entry `id` or the first one. */
  private button(action: Action, id?: string): HTMLButtonElement | null {
    const found = [
      ...this.host.querySelectorAll<HTMLButtonElement>(`button[data-action="${action}"]`),
    ].find((b) => id === undefined || b.dataset["command"] === id);
    return found && !found.disabled ? found : null;
  }

  /** The list is rendered again first: a moved row loses the focus, a new one does not exist yet. */
  private focusAfterRender(target: () => HTMLButtonElement | null): void {
    afterNextRender(() => target()?.focus(), { injector: this.injector });
  }
}
