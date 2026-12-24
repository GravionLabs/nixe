import type { OnDestroy, OnInit } from "@angular/core";
import {
  Component,
  ElementRef,
  Injector,
  afterNextRender,
  computed,
  effect,
  inject,
  signal,
  untracked,
  viewChild,
  input,
} from "@angular/core";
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
import { KeyboardService } from "../../core/shell/keyboard.service";
import { MobileDrawerService } from "../../core/shell/mobile-drawer.service";
import { NOTE_BAR_SPACE } from "../../core/shell/note-bar-space";
import { TabsService } from "../../core/tabs/tabs.service";
import { VaultOpsService } from "../../core/workspace/vault-ops.service";
import { basename } from "../../core/markdown/paths";
import { NoteSheetService } from "../note-sheet/note-sheet.service";
import { TabOverviewService } from "../tab-overview/tab-overview.service";
import { viewModeDisabled, viewModes } from "../toolbar/view-modes";

/** The space between the bar and the last line above it, in px. */
const GAP = 8;

/** How far (CSS px) the note must scroll down in one go before the bar gets out of the way. */
export const HIDE_SCROLL = 24;

/** The order of the segmented control: what is read most comes first. */
const ORDER: readonly ViewMode[] = ["reading", "live", "source"];

/**
 * The floating bar of the open note on a phone (#1404): back, the view mode, the zoom ("Aa") and "more".
 * It floats centered above the bottom safe area and writes the room it takes into
 * `--nixe-note-bar-space`, which the editor and the reading view add to their bottom padding.
 *
 * It gets out of the way (#1405): scrolling the note down by more than `HIDE_SCROLL` hides it, scrolling up,
 * reaching the end of the note or a tap on the reading view shows it again, and it is hidden while the on-screen
 * keyboard is open. While its popover, its menu, its dialog, the drawer, the note sheet or the tab overview
 * is open it stays.
 *
 * The tab button shows the number of open tabs and opens the tab overview (#1667); it gets the focus back
 * when the overview closes. The note button opens the note sheet (#1406) and gets the focus back when it
 * closes. It stays shown then (a heading of the sheet scrolls the note down) until the note is touched or
 * the focus leaves the bar.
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
    "[class.away]": "hidden()",
    "[attr.inert]": "hidden() ? '' : null",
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
  private readonly keyboard = inject(KeyboardService);
  private readonly drawer = inject(MobileDrawerService);
  private readonly sheet = inject(NoteSheetService);
  private readonly overview = inject(TabOverviewService);
  private readonly injector = inject(Injector);
  private observer: ResizeObserver | null = null;
  /** The last scrollTop of each scroll container of the note. */
  private scrolled = new WeakMap<Element, number>();
  /** The way down since the last scroll up, end of the note or tap. */
  private down = 0;
  /** The box that holds the note; without it the parent of the bar. */
  readonly region = input<HTMLElement>();
  /** The box whose scrolls, taps and wheels are listened to. */
  private note: HTMLElement | null = null;

  private readonly zoomPopover = viewChild<HxPopover>("zoomPopover");
  private readonly moreMenu = viewChild<HxMenu>("moreMenu");
  /** True after the note was scrolled down; scrolling up, the end of the note or a tap clears it. */
  private readonly scrolledAway = signal(false);
  /** The sheet was opened from here: the bar stays for the focus it gets back. */
  private readonly held = signal(false);
  /** A popover, menu, dialog, the drawer, the note sheet or the tab overview is open: the bar stays. */
  private readonly overlayOpen = computed(
    () =>
      // The host binding is read before the view queries resolve.
      this.zoomPopover()?.open() === true ||
      this.moreMenu()?.open() === true ||
      this.renaming() !== null ||
      this.drawer.visible() ||
      this.sheet.visible() ||
      this.overview.visible(),
  );
  protected readonly hidden = computed(
    () => !this.overlayOpen() && (this.keyboard.open() || (this.scrolledAway() && !this.held())),
  );

  protected readonly sheetOpen = this.sheet.visible.asReadonly();
  protected readonly overviewOpen = this.overview.visible.asReadonly();

  /** The open tabs of every pane: the phone shows no tab bar, the overview lists them (#1667). */
  protected readonly tabCount = computed(() =>
    this.tabs.panes().reduce((sum, pane) => sum + pane.tabs.length, 0),
  );
  protected readonly tabsLabel = computed(
    () =>
      $localize`:Accessible name of the button with the number of open tabs@@noteBar.tabs.label:Tabs, ${this.tabCount()}:count: open`,
  );

  protected readonly label = $localize`:Accessible name of the floating bar of the open note on a phone@@noteBar.label:Note`;
  protected readonly modes = ORDER.map((id) => viewModes().find((mode) => mode.id === id)!);
  protected readonly menuItems = signal<HxMenuItem[]>([]);
  /** The path of the note that is being renamed, or null. */
  protected readonly renaming = signal<string | null>(null);
  protected readonly name = signal("");

  /** The note button is for a note: a PDF, a book and every other view have no note sheet. */
  protected readonly noteShown = computed(
    () => this.tabs.activeTab().view() === null && this.doc.path() !== null,
  );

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

  constructor() {
    // Another note starts with the bar shown; the scroll it restores is a baseline, not a move.
    effect(() => {
      this.doc.path();
      untracked(() => this.show());
    });
    this.refocus(this.sheet.visible, ".note");
    this.refocus(this.overview.visible, ".tabs");
  }

  ngOnInit(): void {
    this.note = this.region() ?? this.element.parentElement;
    // `scroll` does not bubble: the capture phase sees the scroll of the editor and of the reading view.
    document.addEventListener("scroll", this.onScroll, { capture: true, passive: true });
    this.note?.addEventListener("click", this.onTap);
    this.note?.addEventListener("touchstart", this.onReach, { passive: true });
    this.note?.addEventListener("wheel", this.onReach, { passive: true });
    this.element.addEventListener("focusout", this.onFocusOut);
    if (typeof ResizeObserver === "undefined") return;
    this.observer = new ResizeObserver(() => this.writeSpace());
    this.observer.observe(this.element);
    // The safe area under the bar changes with a rotation, which changes this box too.
    if (this.note) this.observer.observe(this.note);
  }

  ngOnDestroy(): void {
    document.removeEventListener("scroll", this.onScroll, { capture: true });
    this.note?.removeEventListener("click", this.onTap);
    this.note?.removeEventListener("touchstart", this.onReach);
    this.note?.removeEventListener("wheel", this.onReach);
    this.element.removeEventListener("focusout", this.onFocusOut);
    this.observer?.disconnect();
    document.documentElement.style.removeProperty(NOTE_BAR_SPACE);
  }

  private noteButton(): HTMLElement | null {
    return this.element.querySelector<HTMLElement>(".note");
  }

  /** When the sheet of `visible` closes, the button `selector` that opened it gets the focus back. */
  private refocus(visible: () => boolean, selector: string): void {
    let open = false;
    effect(() => {
      const now = visible();
      if (open && !now) {
        // iOS gives a tapped button no focus and the drawer restores what had it: set it here.
        const button = () => this.element.querySelector<HTMLElement>(selector)?.focus();
        afterNextRender(button, { injector: this.injector });
      }
      open = now;
    });
  }

  /** The reader touches or wheels the note again: from here on a scroll hides the bar as before. */
  private readonly onReach = (event: Event): void => {
    if (event.target instanceof Node && this.element.contains(event.target)) return;
    if (this.held()) this.show();
  };

  private readonly onFocusOut = (event: FocusEvent): void => {
    if (this.sheet.visible() || !this.held()) return;
    if (event.relatedTarget instanceof Node && this.element.contains(event.relatedTarget)) return;
    this.show();
  };

  protected openSheet(): void {
    // The drawer of the sheet gives the focus back to what had it when it opened.
    this.noteButton()?.focus();
    this.held.set(true);
    this.sheet.open();
  }

  protected openOverview(): void {
    // The drawer of the overview gives the focus back to what had it when it opened.
    this.element.querySelector<HTMLElement>(".tabs")?.focus();
    this.overview.open();
  }

  private show(): void {
    this.held.set(false);
    this.scrolledAway.set(false);
    this.scrolled = new WeakMap();
    this.down = 0;
  }

  private readonly onScroll = (event: Event): void => {
    const target = event.target;
    if (!(target instanceof Element) || this.element.contains(target)) return;
    if (!this.note?.contains(target)) return;
    const max = target.scrollHeight - target.clientHeight;
    // A box that only scrolls sideways (a wide code block, table or diagram) says nothing about the note.
    if (max <= 0) return;
    // The iOS rubber band reports a scrollTop below 0 at the top and past the end at the bottom: its bounce
    // back is no scroll of the note.
    const top = Math.min(Math.max(target.scrollTop, 0), max);
    const last = this.scrolled.get(target) ?? top;
    this.scrolled.set(target, top);
    if (top >= max - 1) {
      this.scrolledAway.set(false);
      this.down = 0;
    } else if (top < last) {
      this.scrolledAway.set(false);
      this.down = 0;
    } else if (top > last) {
      this.down += top - last;
      if (this.down > HIDE_SCROLL) this.scrolledAway.set(true);
    }
  };

  /** A tap on the reading view brings the bar back; one in the editor opens the keyboard instead. */
  private readonly onTap = (event: Event): void => {
    if (event.target instanceof Element && event.target.closest("app-viewer")) this.show();
  };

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
          command: () => {
            // The menu gives the focus back to its button, which would take it from the search field
            // of the editor: close it first, without that.
            if (id === "find" && this.editor.editing()) menu.hide(false);
            this.run(id);
          },
        },
      ];
    };
    this.menuItems.set([
      // The only way to the palette of a phone without a keyboard (#1624).
      ...command("command-palette"),
      { separator: true },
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
