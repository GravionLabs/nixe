/** The choice of the Graph tab as it is saved per vault (#1476); pure, without Angular. */
import { DEFAULT_FILTER, MAX_DEPTH, type ColorBy, type GraphFilter } from "./graph-core";

/** What is saved of a Graph tab: the filters without the search text, *Color by*, *Local graph* and *Depth*. */
export interface SavedChoice {
  readonly filter?: Partial<GraphFilter>;
  readonly colorBy?: ColorBy;
  readonly local?: boolean;
  readonly depth?: number;
}

/** The saved choice of each vault, by vault folder. */
export type GraphChoices = Record<string, SavedChoice>;

const COLOR_BY: readonly ColorBy[] = ["none", "folder", "tag", "root"];

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/**
 * Reads a saved choice field by field: a field of the wrong type or value is left out, so it keeps its
 * default, and an unknown one is ignored. The search text is never read.
 */
export function parseChoice(value: unknown): SavedChoice {
  if (!isObject(value)) return {};
  const out: { -readonly [K in keyof SavedChoice]: SavedChoice[K] } = {};
  const filter = parseFilter(value["filter"]);
  if (Object.keys(filter).length > 0) out.filter = filter;
  const colorBy = value["colorBy"];
  if (COLOR_BY.includes(colorBy as ColorBy)) out.colorBy = colorBy as ColorBy;
  if (typeof value["local"] === "boolean") out.local = value["local"];
  const depth = value["depth"];
  if (Number.isInteger(depth) && (depth as number) >= 1 && (depth as number) <= MAX_DEPTH) {
    out.depth = depth as number;
  }
  return out;
}

function parseFilter(value: unknown): Partial<GraphFilter> {
  if (!isObject(value)) return {};
  const out: { -readonly [K in keyof GraphFilter]?: GraphFilter[K] } = {};
  if (typeof value["folder"] === "string") out.folder = value["folder"];
  if (Array.isArray(value["hidden"])) {
    out.hidden = [
      ...new Set(value["hidden"].filter((v): v is string => typeof v === "string" && v !== "")),
    ];
  }
  if (typeof value["tag"] === "string") out.tag = value["tag"];
  if (typeof value["orphans"] === "boolean") out.orphans = value["orphans"];
  const minLinks = value["minLinks"];
  if (Number.isInteger(minLinks) && (minLinks as number) >= 0) out.minLinks = minLinks as number;
  if (typeof value["attachments"] === "boolean") out.attachments = value["attachments"];
  if (typeof value["unresolved"] === "boolean") out.unresolved = value["unresolved"];
  return out;
}

/** Reads the saved choices of every vault defensively; an entry that is not an object is dropped. */
export function sanitizeGraphChoices(value: unknown): GraphChoices {
  if (!isObject(value)) return {};
  const out: GraphChoices = {};
  for (const [root, raw] of Object.entries(value)) {
    if (isObject(raw)) out[root] = parseChoice(raw);
  }
  return out;
}

/** The part of a tab's choice that is saved: without the search text and the open panel. */
export function savedChoice(choice: {
  readonly filter: GraphFilter;
  readonly colorBy: ColorBy | null;
  readonly local: boolean;
  readonly depth: number;
}): SavedChoice {
  const { query: _query, ...filter } = choice.filter;
  return {
    filter,
    ...(choice.colorBy === null ? {} : { colorBy: choice.colorBy }),
    local: choice.local,
    depth: choice.depth,
  };
}

/** The full filter of a saved one: every field it lacks has its default, and the search is empty. */
export function filterOf(saved: SavedChoice): GraphFilter {
  return { ...DEFAULT_FILTER, ...saved.filter, query: "" };
}

/**
 * `filter` without the folders and the tag that are no longer in the graph: a missing *Folder* or *Tag*
 * goes back to all, a missing hidden folder is dropped.
 */
export function withoutMissing(
  filter: GraphFilter,
  folders: readonly string[],
  tags: readonly string[],
): GraphFilter {
  const known = new Set(folders);
  const lowerTags = new Set(tags.map((tag) => tag.toLowerCase()));
  const folder = known.has(filter.folder) ? filter.folder : "";
  const hidden = filter.hidden.filter((name) => known.has(name));
  const tag = lowerTags.has(filter.tag.toLowerCase()) ? filter.tag : "";
  if (folder === filter.folder && hidden.length === filter.hidden.length && tag === filter.tag) {
    return filter;
  }
  return { ...filter, folder, hidden, tag };
}

/** The choices of the vaults still in `recent`; the others are dropped so the store cannot grow. */
export function pruneGraphChoices(choices: GraphChoices, recent: readonly string[]): GraphChoices {
  return Object.fromEntries(Object.entries(choices).filter(([root]) => recent.includes(root)));
}

/** `choices` after the vault at `from` moved to `to`. */
export function moveGraphChoices(choices: GraphChoices, from: string, to: string): GraphChoices {
  const { [from]: choice, ...others } = choices;
  return choice ? { ...others, [to]: choice } : choices;
}
