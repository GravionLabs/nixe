import { DestroyRef, ElementRef, Injector, afterNextRender, inject } from "@angular/core";

import { FocusService } from "../../core/shell/focus.service";

/**
 * Where the focus of the terminal panel goes (#1835); called while the panel is constructed. The
 * command palette only borrows the focus: a command it runs sees the place the focus had before.
 */
export function panelFocus() {
  const host = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
  const injector = inject(Injector);
  /** The focus was last in the panel. */
  let had = false;
  // Not `hx-command-palette`: hx-dialog renders the palette in an overlay, outside of that element.
  const inPalette = (element: Element | null) => !!element?.closest(".hx-command-palette-panel");
  const onFocus = (event: Event) => {
    const target = event.target as Element;
    if (!inPalette(target)) had = host.contains(target);
  };
  // A click elsewhere takes the focus from the panel, also on what cannot have it.
  const onPointerDown = (event: Event) => {
    const target = event.target as Element;
    if (!host.contains(target) && !inPalette(target)) had = false;
  };
  document.addEventListener("focusin", onFocus, true);
  document.addEventListener("pointerdown", onPointerDown, true);
  inject(DestroyRef).onDestroy(() => {
    document.removeEventListener("focusin", onFocus, true);
    document.removeEventListener("pointerdown", onPointerDown, true);
  });

  return {
    /** The focus is in the panel, or was until the palette took it. */
    inPanel(): boolean {
      const active = document.activeElement;
      return host.contains(active) || (had && (active === document.body || inPalette(active)));
    },
    /** Gives the focus back to the note. */
    toNote(): void {
      void injector.get(FocusService).focusNote();
    },
    /**
     * Focuses `target` after the render, if it is still `wanted` then: a panel that is being shown
     * still has `display: none`, and the browser ignores a focus there.
     */
    afterRender(target: { focus(): void }, wanted: () => boolean): void {
      afterNextRender(() => (wanted() ? target.focus() : undefined), { injector });
    },
  };
}
