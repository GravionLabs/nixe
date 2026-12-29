import { Directive, afterRenderEffect, inject, untracked } from "@angular/core";
import type { ElementRef } from "@angular/core";
import { HxCommandPalette } from "@gravionlabs/helix-app";
import type { HxQuickPick } from "@gravionlabs/helix-ui";

import { firstChoice } from "../../core/commands/palette-search";
import { PaletteService, SEARCH_PAUSE_MS } from "../../core/commands/palette.service";
import { inputLabel, resultsText } from "../../core/commands/palette-modes";
import { detectPlatform } from "../../core/appearance/appearance-core";
import { isMobileLayout } from "../../core/shell/mobile-layout";

/** The keys that move the selection of `hx-quick-pick`. */
const MOVE_KEYS = new Set(["ArrowUp", "ArrowDown", "PageUp", "PageDown", "Home", "End"]);

/**
 * What Nixe adds to `hx-command-palette`: its texts, the pause of the search, the height on a phone and
 * the row that is selected first (`firstChoice`), for which Helix has no option. It reads the quick pick
 * of the palette, which Helix keeps private.
 */
@Directive({
  selector: "hx-command-palette[appPaletteOverlay]",
  exportAs: "appPaletteOverlay",
})
export class PaletteOverlayDirective {
  private readonly component = inject(HxCommandPalette);
  private readonly palette = inject(PaletteService);
  /** The pause before the list follows the typed text. */
  readonly delay = SEARCH_PAUSE_MS;
  /** The name of the dialog and its field. */
  readonly label = () => inputLabel(this.palette.title());
  /** What a screen reader hears for the number of rows. */
  readonly results = (count: number) =>
    resultsText(this.palette.mode(), this.palette.latest, count);

  /** True once a key moved the selection of the list shown. */
  private moved = false;

  constructor() {
    // On each opening, as the picker exists from the start of the app: the selection starts anew, and the
    // window may have another width by now.
    afterRenderEffect(() => {
      if (!this.palette.visible()) return;
      this.moved = false;
      // The phone layout (#152), also an iPhone in landscape: the list leaves room for the keyboard.
      const mobile = isMobileLayout(window.innerWidth, detectPlatform(navigator.userAgent));
      const style = document.documentElement.style;
      if (mobile) style.setProperty("--h-command-palette-max-height", "calc(100dvh - 10rem)");
      else style.removeProperty("--h-command-palette-max-height");
    });
    afterRenderEffect((onCleanup) => {
      const internals = this.component as unknown as {
        picker: () => HxQuickPick | undefined;
        pickerElement: () => ElementRef<HTMLElement> | undefined;
      };
      const picker = internals.picker();
      const element = internals.pickerElement()?.nativeElement;
      if (!picker || !element) return;
      this.moved = false;
      const onKey = (event: Event) => {
        if (MOVE_KEYS.has((event as KeyboardEvent).key)) this.moved = true;
      };
      const onInput = () => (this.moved = false);
      // After the listener of Helix, which brings the list up to the typed text first.
      element.addEventListener("keydown", onKey, true);
      element.addEventListener("input", onInput, true);
      const selection = picker.active.subscribe((id) => this.select(picker, id));
      // Untracked: a selection that moves must not set the listeners up anew.
      untracked(() => this.select(picker, picker.active()));
      onCleanup(() => {
        selection.unsubscribe();
        element.removeEventListener("keydown", onKey, true);
        element.removeEventListener("input", onInput, true);
      });
    });
    // Helix keeps a selected row as long as it is listed, also when a better one arrives later, as the
    // notes do while they load.
    afterRenderEffect(() => {
      const picker = (
        this.component as unknown as { picker: () => HxQuickPick | undefined }
      ).picker();
      picker?.items();
      if (picker) untracked(() => this.selectFirstChoice(picker));
    });
  }

  /** Selects the first choice of the list shown, unless a key moved the selection. */
  private selectFirstChoice(picker: HxQuickPick): void {
    const rows = this.palette.latest;
    if (!this.moved) picker.active.set(rows[firstChoice(rows.map((row) => row.value))]?.id);
  }

  /** Moves the selection Helix put on the first row to the first choice. */
  private select(picker: HxQuickPick, id: string | undefined): void {
    const rows = this.palette.latest;
    const first = firstChoice(rows.map((row) => row.value));
    if (!this.moved && first > 0 && id === rows[0]?.id) picker.active.set(rows[first].id);
    else this.palette.highlighted.set(id);
  }
}
