import type { OnDestroy, OnInit } from "@angular/core";
import { Component, ElementRef, computed, inject, signal } from "@angular/core";
import type { HxMenuItem } from "@gravionlabs/helix-ui";
import {
  HxButton,
  HxDialog,
  HxField,
  HxInput,
  HxMenu,
  HxPopover,
  HxSelectButton,
  HxSelectButtonOption,
  HxTooltip,
} from "@gravionlabs/helix-ui";

import { CommandRegistry, isAvailable } from "../../core/commands/command-registry";
import { EditorService } from "../../core/editor/editor.service";
import { DocumentService } from "../../core/file/document.service";
import { commandErrorMessage } from "../../core/i18n/command-error";
import { SettingsService } from "../../core/settings/settings.service";
import type { ViewMode } from "../../core/settings/settings-core";
import { AppActionsService } from "../../core/shell/app-actions.service";
import { NOTE_BAR_SPACE } from "../../core/shell/note-bar-space";
import { TabsService } from "../../core/tabs/tabs.service";
import { VaultOpsService } from "../../core/workspace/vault-ops.service";
import { basename } from "../../core/markdown/paths";
import { VIEW_MODES, viewModeDisabled } from "../toolbar/view-modes";

/** The space between the bar and the last line above it, in px. */
const GAP = 8;

/** The order of the segmented control: what is read most comes first. */
const ORDER: readonly ViewMode[] = ["reading", "live", "source"];

/**
 * The floating bar of the open note on a phone (#1404): back, the view mode, the zoom ("Aa") and "more".
 * It floats centered above the bottom safe area and writes the room it takes into
 * `--nixe-note-bar-space`, which the editor and the reading view add to their bottom padding.
 */
@Component({
  selector: "app-note-bar",
  imports: [
    HxButton,
    HxDialog,
    HxField,
    HxInput,
    HxMenu,
    HxPopover,
    HxSelectButton,
    HxSelectButtonOption,
    HxTooltip,
  ],
  templateUrl: "./note-bar.component.html",
  styleUrl: "./note-bar.component.css",
  host: {
    role: "toolbar",
    "[attr.aria-label]": "label",
  },
})
export class NoteBarComponent implements OnInit, OnDestroy {
  protected readonly doc = inject(DocumentService);
  protected readonly editor = inject(EditorService);
  private readonly settings = inject(SettingsService);
  private readonly tabs = inject(TabsService);
  private readonly commands = inject(CommandRegistry);
  private readonly ops = inject(VaultOpsService);
  private readonly actions = inject(AppActionsService);
  private readonly element = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
  private observer: ResizeObserver | null = null;

  protected readonly label = $localize`:Accessible name of the floating bar of the open note on a phone@@noteBar.label:Note`;
  protected readonly modes = ORDER.map((id) => VIEW_MODES.find((mode) => mode.id === id)!);
  protected readonly menuItems = signal<HxMenuItem[]>([]);
  /** The path of the note that is being renamed, or null. */
  protected readonly renaming = signal<string | null>(null);
  protected readonly name = signal("");

  /** A PDF and a book have no view mode. */
  protected readonly modeShown = computed(() => {
    const view = this.tabs.activeTab().view();
    return view !== "pdf" && view !== "epub";
  });
  /** The zoom the buttons change: the one of the active PDF, else the one of the notes and books. */
  protected readonly zoom = computed(() =>
    Math.round(this.tabs.activePdf()?.scale() ?? this.settings.zoom()),
  );
  protected readonly resetZoomLabel = computed(
    () => $localize`:@@mobile.zoom.reset:Reset zoom (${this.zoom()}:INTERPOLATION:%)`,
  );

  ngOnInit(): void {
    if (typeof ResizeObserver === "undefined") return;
    this.observer = new ResizeObserver(() => this.writeSpace());
    this.observer.observe(this.element);
    // The safe area under the bar changes with a rotation, which changes this box too.
    if (this.element.parentElement) this.observer.observe(this.element.parentElement);
  }

  ngOnDestroy(): void {
    this.observer?.disconnect();
    document.documentElement.style.removeProperty(NOTE_BAR_SPACE);
  }

  /** The height of the bar, its distance to the bottom edge and the gap above it. */
  private writeSpace(): void {
    const bottom = Number.parseFloat(getComputedStyle(this.element).bottom) || 0;
    const space = this.element.offsetHeight + bottom + GAP;
    document.documentElement.style.setProperty(NOTE_BAR_SPACE, `${space}px`);
  }

  protected modeDisabled(): boolean {
    return viewModeDisabled(this.doc, this.editor);
  }

  protected setMode(group: HxSelectButton, mode: unknown): void {
    if (mode === this.editor.mode()) return;
    // The control shows the mode of the editor, not the tap: a switch that fails leaves it as it was.
    group.value.set(this.editor.mode());
    this.commands.execute(`view-${mode as ViewMode}`);
  }

  protected run(id: string): void {
    this.commands.execute(id);
  }

  protected toggleZoom(popover: HxPopover, event: Event): void {
    popover.toggle(event);
  }

  protected toggleMore(menu: HxMenu, event: Event): void {
    const command = (id: string, disabled = false): HxMenuItem[] => {
      const found = this.commands.get(id);
      if (!found) return [];
      return [
        {
          label: found.title,
          disabled: disabled || !isAvailable(found),
          command: () => this.run(id),
        },
      ];
    };
    this.menuItems.set([
      ...command("forward", !this.doc.canGoForward()),
      ...command("bookmark-note"),
      ...command("find"),
      {
        label: $localize`:@@noteBar.rename:Rename…`,
        disabled: this.doc.path() === null,
        command: () => this.startRename(),
      },
      { separator: true },
      ...command("export-html"),
      ...command("export-pdf"),
    ]);
    menu.toggle(event);
  }

  private startRename(): void {
    const path = this.doc.path();
    if (path === null) return;
    this.name.set(basename(path));
    this.renaming.set(path);
  }

  protected async rename(event: Event): Promise<void> {
    event.preventDefault();
    const path = this.renaming();
    this.renaming.set(null);
    const name = this.name().trim();
    if (path === null || name === "" || name === basename(path)) return;
    try {
      await this.ops.rename(path, name);
    } catch (err) {
      this.actions.showError(commandErrorMessage(err));
    }
  }
}
