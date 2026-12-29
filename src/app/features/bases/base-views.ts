import { afterNextRender, computed, inject, signal } from "@angular/core";
import type { Injector, Signal, WritableSignal } from "@angular/core";
import type { HxMenu, HxMenuItem } from "@gravionlabs/helix-ui";

import { DialogService } from "../../core/dialog/dialog.service";
import { backend } from "../../core/file/backend";
import type { BaseResult, BaseView } from "../../core/file/backend";
import { commandErrorMessage } from "../../core/i18n/command-error";
import { joinPath } from "../../core/markdown/paths";
import type { BaseChoice } from "../../core/tabs/tabs.service";
import { isLinkableViewName, notesOfView, planViewRename } from "./base-rename";
import type { ViewLinkSource } from "./base-rename";
import { baseText } from "./base-texts";
import type { BaseWriter } from "./base-writer";

/** What the view switcher of a base works on. */
export interface ViewsHost {
  views: WritableSignal<BaseView[]>;
  active: WritableSignal<number | null>;
  choice: WritableSignal<BaseChoice>;
  result: WritableSignal<BaseResult | null>;
  error: WritableSignal<string | null>;
  notice: WritableSignal<string | null>;
  /** Views are added, renamed, duplicated, switched and deleted in the tab of a `.base` file. */
  canEdit: Signal<boolean>;
  file: () => string | null;
  vaultRoot: () => string | null;
  writer: BaseWriter;
  element: HTMLElement;
  injector: Injector;
}

/** The views of a base: the switcher, its menu and the rename of a view. */
export class BaseViews {
  readonly options = computed(() =>
    this.context
      .views()
      .map((view, index) => ({ index, label: view.name ?? baseText.viewDefault(index) })),
  );

  readonly canEdit: Signal<boolean>;
  private readonly dialogs = inject(DialogService);

  constructor(private readonly context: ViewsHost) {
    this.canEdit = context.canEdit;
  }

  /** The vault-relative path of the base of the tab. */
  private baseRel(): string | null {
    const path = this.context.file();
    const root = this.context.vaultRoot();
    const prefix = root ? `${root.replace(/\/$/, "")}/` : null;
    return path !== null && prefix && path.startsWith(prefix) ? path.slice(prefix.length) : null;
  }

  /** Shows another view in this tab, with its own sort. */
  show(index: number): void {
    const view = this.context.views()[index];
    if (!view || index === this.context.active()) return;
    // The table of the view before is not shown while this one is read.
    this.context.result.set(null);
    this.context.error.set(null);
    this.context.active.set(index);
    this.context.choice.set({ view: { index, name: view.name }, sort: null });
  }

  /** The index of the view whose name is being edited; null when none. */
  readonly renaming = signal<number | null>(null);
  readonly renameError = signal<string | null>(null);
  private busy = false;
  private readonly menuView = signal(0);
  readonly menuLabel = $localize`:@@base.view.menu:View menu`;
  readonly addLabel = $localize`:@@base.view.add:Add a view`;

  /** The entries of the menu of the view `menuView`. */
  readonly menuItems = computed<HxMenuItem[]>(() => {
    const index = this.menuView();
    const current = this.context.views()[index]?.type;
    const types = [
      { type: "table", label: $localize`:@@base.view.showTable:Show as table` },
      { type: "cards", label: $localize`:@@base.view.showCards:Show as cards` },
      { type: "list", label: $localize`:@@base.view.showList:Show as list` },
      { type: "kanban", label: $localize`:@@base.view.showKanban:Show as kanban` },
    ] as const;
    return [
      {
        label: $localize`:@@base.view.rename:Rename`,
        command: () => this.beginRename(index),
      },
      {
        label: $localize`:@@base.view.duplicate:Duplicate`,
        command: () => void this.duplicate(index),
      },
      ...types
        .filter((t) => t.type !== current)
        .map((t) => ({ label: t.label, command: () => void this.setType(index, t.type) })),
      {
        label: $localize`:@@base.view.delete:Delete`,
        disabled: this.context.views().length < 2,
        command: () => void this.remove(index),
      },
    ];
  });

  private readonly linkSource: ViewLinkSource = {
    backlinks: (rel) => backend.backlinks(rel),
    read: (rel) => backend.readTextFile(joinPath(this.context.vaultRoot() ?? "", rel)),
  };

  /** The label of view `index` as the switcher shows it. */
  labelOf(index: number): string {
    return this.context.views()[index]?.name ?? baseText.viewDefault(index);
  }

  /** `View n` for the first n that no view has, from the number after the last view. */
  private freeName(stem: string, first: number): string {
    const names = new Set(this.context.views().map((_, i) => this.labelOf(i)));
    let n = first;
    while (names.has(`${stem} ${n}`)) n++;
    return `${stem} ${n}`;
  }

  /** **+** of the switcher: a new table view with the `order` of the shown one, named in rename. */
  async add(): Promise<void> {
    // A base without views shows one implicit view: the new one is the second.
    const index = Math.max(this.context.views().length, 1);
    const name = this.freeName("View", index + 1);
    if (
      !(await this.context.writer.apply({
        kind: "addView",
        from: this.context.active() ?? 0,
        name,
      }))
    )
      return;
    this.showNew(index, name);
    this.beginRename(index);
  }

  private showNew(index: number, name: string): void {
    this.context.result.set(null);
    this.context.error.set(null);
    this.context.active.set(index);
    this.context.choice.set({ view: { index, name }, sort: null });
  }

  beginRename(index: number): void {
    this.renameError.set(null);
    this.renaming.set(index);
    // The field is there after the next render: it takes the focus with its text selected.
    afterNextRender(
      () => {
        const input = this.context.element.querySelector<HTMLInputElement>(".view-rename input");
        input?.focus();
        input?.select();
      },
      { injector: this.context.injector },
    );
  }

  cancelRename(): void {
    this.renameError.set(null);
    this.renaming.set(null);
  }

  /**
   * Renames view `index` to the typed name; the embeds and links of the view in other notes are
   * rewritten after the confirmation that lists them. True when the field can close.
   */
  async commitRename(index: number, input: HTMLInputElement): Promise<boolean> {
    if (this.busy || this.renaming() !== index) return false;
    const name = input.value.trim();
    const old = this.context.views()[index]?.name ?? null;
    if (name === this.labelOf(index)) {
      this.cancelRename();
      return true;
    }
    this.busy = true;
    try {
      if (!name) throw new Error($localize`:@@base.view.empty:The name cannot be empty.`);
      if (this.context.views().some((_, i) => i !== index && this.labelOf(i) === name))
        throw new Error($localize`:@@base.view.taken:Another view has this name.`);
      const rel = this.baseRel();
      const changes =
        old !== null && rel !== null
          ? await planViewRename(this.linkSource, rel, old, name).catch(() => [])
          : [];
      if (changes.length > 0 && !isLinkableViewName(name))
        throw new Error(
          $localize`:@@base.view.unlinkable:A view that is embedded cannot have [ ] | # or a leading ^ in its name.`,
        );
      if (
        changes.length > 0 &&
        !(await this.dialogs.ask(this.relinkMessage(changes), this.relinkOptions()))
      )
        return false;
      if (!(await this.context.writer.apply({ kind: "renameView", view: index, name }))) {
        this.cancelRename();
        return true;
      }
      const root = this.context.vaultRoot() ?? "";
      for (const change of changes) {
        try {
          await backend.replaceTextFile(joinPath(root, change.path), change.before, change.after);
        } catch (err) {
          this.context.notice.set(
            $localize`:@@base.view.relinkFailed:The links in ${change.path}:note: were not updated: ${commandErrorMessage(err)}:reason:`,
          );
        }
      }
      if (this.context.active() === index)
        this.context.choice.set({ view: { index, name }, sort: null });
      this.cancelRename();
      return true;
    } catch (err) {
      this.renameError.set(commandErrorMessage(err));
      return false;
    } finally {
      this.busy = false;
    }
  }

  private relinkMessage(changes: { path: string; links: number }[]): string {
    const shown = changes.slice(0, 10).map((c) => `• ${c.path} (${c.links})`);
    if (changes.length > shown.length)
      shown.push(
        $localize`:@@base.view.relink.more:… and ${changes.length - shown.length}:count: more`,
      );
    return $localize`:@@base.view.relink.message:Embeds and links of this view in ${changes.length}:count: note(s) will be updated:\n\n${shown.join("\n")}:list:`;
  }

  private relinkOptions(): { title: string; okLabel: string } {
    return {
      title: $localize`:@@base.view.relink.title:Rename view`,
      okLabel: $localize`:@@base.view.relink.ok:Rename`,
    };
  }

  /** A copy of view `index` after it, shown and named in rename. */
  async duplicate(index: number): Promise<void> {
    const name = this.freeName(this.labelOf(index), 2);
    if (!(await this.context.writer.apply({ kind: "duplicateView", view: index, name }))) return;
    this.showNew(index + 1, name);
    this.beginRename(index + 1);
  }

  async setType(index: number, type: "table" | "cards" | "list" | "kanban"): Promise<void> {
    await this.context.writer.apply({ kind: "setViewType", view: index, type });
  }

  /** Removes view `index`; a view that notes embed is named to the user first. */
  async remove(index: number): Promise<void> {
    if (this.context.views().length < 2) return;
    const name = this.context.views()[index]?.name ?? null;
    const rel = this.baseRel();
    const notes =
      name !== null && rel !== null
        ? await notesOfView(this.linkSource, rel, name).catch(() => [])
        : [];
    if (notes.length > 0) {
      const shown = notes.slice(0, 10).map((n) => `• ${n}`);
      if (notes.length > shown.length)
        shown.push(
          $localize`:@@base.view.relink.more:… and ${notes.length - shown.length}:count: more`,
        );
      const ok = await this.dialogs.ask(
        $localize`:@@base.view.deleteEmbedded:The view ${name}:name: is embedded or linked in ${notes.length}:count: note(s). They will show it as missing.\n\n${shown.join("\n")}:list:`,
        {
          title: $localize`:@@base.view.deleteTitle:Delete view`,
          okLabel: $localize`:@@base.view.delete:Delete`,
        },
      );
      if (!ok) return;
    }
    if (!(await this.context.writer.apply({ kind: "deleteView", view: index }))) return;
    // The first view is shown instead, as for a view that is gone.
    this.context.choice.set({ view: null, sort: null });
  }

  /** A right click on a view of the switcher opens its menu there. */
  contextMenu(event: MouseEvent, menu: HxMenu): void {
    const host = event.currentTarget as HTMLElement;
    if (!this.context.canEdit()) return;
    const buttons = [...host.querySelectorAll<HTMLElement>("button, [role='radio']")];
    const hit = buttons.findIndex((b) => b.contains(event.target as Node));
    event.preventDefault();
    this.menuView.set(hit < 0 ? (this.context.active() ?? 0) : hit);
    menu.showAt({ x: event.clientX, y: event.clientY }, host);
  }

  /** The menu key (or Shift+F10) on the switcher opens the menu of the shown view. */
  menuKey(event: KeyboardEvent, menu: HxMenu): void {
    const host = event.currentTarget as HTMLElement;
    if (
      !this.context.canEdit() ||
      (event.key !== "ContextMenu" && !(event.shiftKey && event.key === "F10"))
    )
      return;
    event.preventDefault();
    const target = (event.target as HTMLElement | null)?.closest("button, [role='radio']");
    const rect = (target ?? host).getBoundingClientRect();
    this.menuView.set(this.context.active() ?? 0);
    menu.showAt({ x: rect.left, y: rect.bottom }, target ?? host);
  }

  /** The … button after the switcher: the menu of the shown view. */
  openMenu(event: Event, menu: HxMenu): void {
    this.menuView.set(this.context.active() ?? 0);
    menu.toggle(event);
  }
}
