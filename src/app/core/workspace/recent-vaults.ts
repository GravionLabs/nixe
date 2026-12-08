import { sanitizePanelWidth, sanitizeTocWidth } from "../panel/panel-width";
import type { LayoutState } from "../tabs/layout";
import { sanitizeLayout } from "../tabs/layout";

/** How many vaults `File → Open recent` remembers. */
export const MAX_RECENT_VAULTS = 5;

/** What a vault restores when it is opened again. */
export interface VaultState {
  /** The note that was open, as an absolute path. */
  note: string | null;
  sidebar: boolean;
  backlinks: boolean;
  outline: boolean;
  /** Width of the right panel in px; absent in states stored before it was resizable. */
  panelWidth?: number;
  /** The table of contents of a book: its width in px and whether it is shown. */
  epubTocWidth?: number;
  linksNavWidth?: number;
  epubTocVisible?: boolean;
  /** The tabs and the split; absent in states stored before tabs existed. */
  layout?: LayoutState;
}

export type VaultStates = Record<string, VaultState>;

/** `path` first, any earlier entry of it removed, at most `max` entries. */
export function addRecent(
  list: readonly string[],
  path: string,
  max = MAX_RECENT_VAULTS,
): string[] {
  return [path, ...list.filter((p) => p !== path)].slice(0, max);
}

export function removeRecent(list: readonly string[], path: string): string[] {
  return list.filter((p) => p !== path);
}

/** The states of the vaults still in `recent`; the others are dropped so the store cannot grow. */
export function pruneStates(states: VaultStates, recent: readonly string[]): VaultStates {
  return Object.fromEntries(Object.entries(states).filter(([path]) => recent.includes(path)));
}

/** Reads a stored list defensively: only strings, no duplicates, at most `max`. */
export function sanitizeRecent(value: unknown, max = MAX_RECENT_VAULTS): string[] {
  if (!Array.isArray(value)) return [];
  const paths = value.filter((p): p is string => typeof p === "string" && p !== "");
  return [...new Set(paths)].slice(0, max);
}

/** Reads stored vault states defensively; an entry with the wrong shape is dropped. */
export function sanitizeStates(value: unknown): VaultStates {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return {};
  const out: VaultStates = {};
  for (const [path, raw] of Object.entries(value)) {
    if (typeof raw !== "object" || raw === null) continue;
    const s = raw as Record<string, unknown>;
    out[path] = {
      note: typeof s["note"] === "string" ? s["note"] : null,
      sidebar: s["sidebar"] !== false,
      backlinks: s["backlinks"] === true,
      outline: s["outline"] === true,
    };
    if (typeof s["panelWidth"] === "number")
      out[path].panelWidth = sanitizePanelWidth(s["panelWidth"]);
    if (typeof s["linksNavWidth"] === "number")
      out[path].linksNavWidth = sanitizeTocWidth(s["linksNavWidth"]);
    if (typeof s["epubTocWidth"] === "number")
      out[path].epubTocWidth = sanitizeTocWidth(s["epubTocWidth"]);
    if (typeof s["epubTocVisible"] === "boolean") out[path].epubTocVisible = s["epubTocVisible"];
    const layout = sanitizeLayout(s["layout"]);
    if (layout) out[path].layout = layout;
  }
  return out;
}

/** `states` after the vault at `from` moved to `to`: its key and the paths below it follow. */
export function moveVaultState(states: VaultStates, from: string, to: string): VaultStates {
  const { [from]: state, ...others } = states;
  if (!state) return states;
  const moved = JSON.parse(JSON.stringify(state), (_key, value: unknown) =>
    typeof value === "string" && value.startsWith(`${from}/`)
      ? `${to}${value.slice(from.length)}`
      : value,
  ) as VaultState;
  return { ...others, [to]: moved };
}
