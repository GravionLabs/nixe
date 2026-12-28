import { type HxFuzzyMatch, hxFuzzyMatch } from "@gravionlabs/helix-ui";

export interface SwitcherEntry {
  /** Vault-relative path. */
  path: string;
  title: string;
  aliases: readonly string[];
  /** Name of the workspace root the note is in; set only while a workspace is open (#117). */
  root?: string;
  /** Absolute path of that root; `path` is relative to it. */
  rootPath?: string;
}

export interface SwitcherMatch {
  entry: SwitcherEntry;
  /** The text that matched: the file name or one of the aliases. */
  label: string;
  isAlias: boolean;
  score: number;
  /** The matched runs of `label`; empty without a query. */
  ranges: readonly TextRange[];
  /** The letters are spread over the label: the match is mostly chance. */
  scattered: boolean;
}

/** A run of matched characters: from `start` up to, not including, `end`. */
export interface TextRange {
  start: number;
  end: number;
}

/** A run of text of a label, matched or not. */
export interface LabelPart {
  text: string;
  matched: boolean;
}

/** Splits `label` into runs of matched and unmatched characters at `ranges` (ascending). */
export function highlightParts(label: string, ranges: readonly TextRange[]): LabelPart[] {
  const parts: LabelPart[] = [];
  let at = 0;
  for (const { start, end } of ranges) {
    if (start > at) parts.push({ text: label.slice(at, start), matched: false });
    parts.push({ text: label.slice(start, end), matched: true });
    at = end;
  }
  if (at < label.length) parts.push({ text: label.slice(at), matched: false });
  return parts;
}

/** The best match of `query` over several texts, with the index of that text; the first on a tie. */
export function bestMatch(
  query: string,
  texts: readonly string[],
): (HxFuzzyMatch & { index: number }) | null {
  let best: (HxFuzzyMatch & { index: number }) | null = null;
  for (const [index, text] of texts.entries()) {
    const found = hxFuzzyMatch(query, text);
    if (found && (!best || found.score > best.score)) best = { ...found, index };
  }
  return best;
}

/** As `hxFuzzyRank` does: scattered matches are listed only when nothing matches better. */
export function withoutChance<T>(matches: readonly T[], scattered: (match: T) => boolean): T[] {
  const better = matches.filter((m) => !scattered(m));
  return better.length ? better : [...matches];
}

/** File name without directory and `.md` extension. */
export function fileLabel(path: string): string {
  const name = path.slice(path.lastIndexOf("/") + 1);
  return name.replace(/\.md$/iu, "");
}

/**
 * Ranks entries by their best fuzzy match (`hxFuzzyMatch`) over file name and aliases. Ties go to
 * the more recently opened note (`recent` lists vault-relative paths, newest first). Without a
 * query the recent notes come first, then the rest alphabetically.
 */
export function rank(
  entries: readonly SwitcherEntry[],
  query: string,
  recent: readonly string[] = [],
): SwitcherMatch[] {
  const order = new Map(recent.map((path, i) => [path, i]));
  const recency = (path: string) => order.get(path) ?? Number.POSITIVE_INFINITY;

  const matches: SwitcherMatch[] = [];
  for (const entry of entries) {
    const labels = [fileLabel(entry.path), ...entry.aliases];
    const found = bestMatch(query, labels);
    if (!found) continue;
    matches.push({
      entry,
      label: labels[found.index]!,
      isAlias: found.index > 0,
      score: found.score,
      ranges: found.ranges,
      scattered: found.kind === "scattered",
    });
  }

  return withoutChance(matches, (m) => m.scattered).sort(
    (a, b) =>
      b.score - a.score ||
      recency(a.entry.path) - recency(b.entry.path) ||
      a.entry.path.localeCompare(b.entry.path),
  );
}

/**
 * Splits a `root:name` (or `root:"two words"`) filter off the query (#117). `roots` are the names
 * lower-cased, `text` is the rest of the query.
 */
export function splitRootFilter(query: string): { roots: string[]; text: string } {
  const roots: string[] = [];
  const text = query
    .replace(
      /(^|\s)root:(?:"([^"]*)"|(\S*))/giu,
      (_all, lead: string, quoted?: string, bare?: string) => {
        const name = (quoted ?? bare ?? "").trim().toLowerCase();
        if (name) roots.push(name);
        return lead;
      },
    )
    .trim();
  return { roots, text };
}
