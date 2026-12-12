/** How many opened notes the switcher remembers per vault. */
export const MAX_RECENT = 50;

/** The recently opened notes by vault folder: vault-relative paths, newest first (#1407). */
export type RecentNotes = Record<string, string[]>;

/** `notes` after `rel` was opened in the vault at `root`: it moves to the top, the list stays at `MAX_RECENT`. */
export function addRecentNote(notes: RecentNotes, root: string, rel: string): RecentNotes {
  const list = notes[root] ?? [];
  return { ...notes, [root]: [rel, ...list.filter((p) => p !== rel)].slice(0, MAX_RECENT) };
}

/** Reads stored recent notes defensively: lists of strings without duplicates, at most `MAX_RECENT` each. */
export function sanitizeRecentNotes(value: unknown): RecentNotes {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return {};
  const out: RecentNotes = {};
  for (const [root, raw] of Object.entries(value)) {
    if (!Array.isArray(raw)) continue;
    const paths = [...new Set(raw.filter((p): p is string => typeof p === "string" && p !== ""))];
    if (paths.length) out[root] = paths.slice(0, MAX_RECENT);
  }
  return out;
}

/** The lists of the vaults still in `recent`; the others are dropped so the store cannot grow. */
export function pruneRecentNotes(notes: RecentNotes, recent: readonly string[]): RecentNotes {
  return Object.fromEntries(Object.entries(notes).filter(([root]) => recent.includes(root)));
}

/** `notes` after the vault at `from` moved to `to`. */
export function moveRecentNotes(notes: RecentNotes, from: string, to: string): RecentNotes {
  const { [from]: list, ...others } = notes;
  return list ? { ...others, [to]: list } : notes;
}
