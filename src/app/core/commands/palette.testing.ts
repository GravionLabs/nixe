// Drives the palette as `hx-command-palette` does: through the modes registered with Helix.
import type { HxPaletteRegistry } from "@gravionlabs/helix-app";

import type { PaletteRow } from "./palette-modes";
import { firstChoice, type PaletteItem } from "./palette-search";
import type { PaletteService } from "./palette.service";

export function paletteDriver(palette: PaletteService, hx: HxPaletteRegistry) {
  const current = () => hx.parse(hx.query());
  const rows = (): readonly PaletteRow[] => {
    const { mode, text } = current();
    return mode!.items(text) as readonly PaletteRow[];
  };
  const items = (): PaletteItem[] => rows().map((row) => row.value);
  return {
    rows,
    items,
    type: (query: string) => hx.setQuery(query),
    /** The item Enter runs before an arrow key is used; null when nothing is listed. */
    current: (): PaletteItem | null => items()[firstChoice(items())] ?? null,
    hints: () => {
      const { mode, text } = current();
      return mode!.hints!(text).map((hint) => hint.label);
    },
    /** Enter or a click on the first choice, as the palette does it: close, then run. */
    enter(mod: boolean): void {
      const { mode } = current();
      const row = rows()[firstChoice(items())]!;
      palette.close();
      mode!.run(row, { mod });
    },
  };
}
