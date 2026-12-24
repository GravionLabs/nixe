import { isMarkdownPath } from "./paths";

export interface WikilinkTarget {
  /** Note part without heading/block; "" for a link to the current note (`[[#Heading]]`). */
  note: string;
  /** `[[Note#Heading]]` */
  heading: string | null;
  /** `[[Note#^block]]` */
  block: string | null;
}

/** A path compared as typed: in NFC (a file name may be stored decomposed). */
function nfc(path: string): string {
  return path.normalize("NFC");
}

/** A path compared ignoring case: lowercased, then NFC. */
function fold(path: string): string {
  return nfc(path.toLowerCase());
}

/**
 * The files of one file list by the keys a link is looked up with, so a link costs no pass over
 * the list. Holds the files in the order of the list.
 */
class FileLookup {
  private readonly stored: ReadonlySet<string>;
  /** By folded path. */
  private readonly byPath = new Map<string, string[]>();
  /** By every folded path suffix that follows a `/`, the basename included. */
  private readonly bySuffix = new Map<string, string[]>();
  private readonly folded = new Map<string, string>();
  private readonly composed = new Map<string, string>();

  constructor(files: readonly string[]) {
    this.stored = new Set(files);
    for (const file of files) {
      const key = this.foldOf(file);
      add(this.byPath, key, file);
      for (let at = key.indexOf("/"); at >= 0; at = key.indexOf("/", at + 1))
        add(this.bySuffix, key.slice(at + 1), file);
    }
  }

  /** The byte-identical path alone, else every file whose path equals `name` in NFC. */
  exact(name: string): readonly string[] {
    if (this.stored.has(name)) return [name];
    const wanted = nfc(name);
    // Paths that are equal in NFC are equal folded too.
    return this.ignoringCase(name).filter((f) => cached(this.composed, f, nfc) === wanted);
  }

  /** Every file whose path equals `path` ignoring case. */
  ignoringCase(path: string): readonly string[] {
    return this.byPath.get(fold(path)) ?? [];
  }

  /** Every file in a folder whose path ends with `/path`, ignoring case. */
  below(path: string): readonly string[] {
    return this.bySuffix.get(fold(path)) ?? [];
  }

  /** `fold(path)`, computed once per path. */
  foldOf(path: string): string {
    return cached(this.folded, path, fold);
  }
}

function add(map: Map<string, string[]>, key: string, file: string): void {
  const files = map.get(key);
  if (files) files.push(file);
  else map.set(key, [file]);
}

function cached(map: Map<string, string>, path: string, key: (path: string) => string): string {
  let value = map.get(path);
  if (value === undefined) map.set(path, (value = key(path)));
  return value;
}

/** One lookup per file list; a list is not changed in place, a new one replaces it. */
const lookups = new WeakMap<readonly string[], FileLookup>();

/** The lookup of `files`, built at the first link that is resolved against them. */
function lookupOf(files: readonly string[]): FileLookup {
  let lookup = lookups.get(files);
  if (!lookup) lookups.set(files, (lookup = new FileLookup(files)));
  return lookup;
}

/** Splits the `data-target` of a wikilink into note, heading and block id. */
export function parseWikilinkTarget(target: string): WikilinkTarget {
  const hash = target.indexOf("#");
  const note = (hash >= 0 ? target.slice(0, hash) : target)
    .trim()
    .replace(/\\/g, "/")
    .replace(/^\/+/, "");
  const fragment = hash >= 0 ? target.slice(hash + 1).trim() : "";
  if (fragment.startsWith("^")) return { note, heading: null, block: fragment.slice(1) || null };
  return { note, heading: fragment || null, block: null };
}

/**
 * Maps a wikilink target to a path in `files` (vault-relative, forward slashes) by Obsidian's rules,
 * like `Resolver::resolve_from` of the core (`vault/resolve.rs`): an exact relative path first,
 * then the path ignoring case, then the path or basename anywhere in the vault. Paths are compared
 * in NFC; the returned path is the stored one.
 *
 * With `source` (the vault-relative note that holds the link), a target starting with `./` or `../`
 * resolves against the folder of `source` only, and of several matches the one nearest to `source`
 * wins (a tie resolves to nothing). Without `source` there is no relative path and an ambiguous
 * target resolves to nothing. Returns null when the target is missing or ambiguous.
 *
 * `files` is prepared once per array (`FileLookup`): pass the same array for every link, and a new
 * one when the files change, never a changed one.
 */
export function resolveWikilink(
  target: string,
  files: readonly string[],
  source?: string | null,
): string | null {
  const { note } = parseWikilinkTarget(target);
  if (!note) return null;
  if (source && isRelative(note)) {
    const path = join(source, note);
    return path === null ? null : atPath(path, lookupOf(files), source);
  }
  return find(note, lookupOf(files), source ?? null);
}

/**
 * Maps the path of a Markdown link or image (percent-decoded, without `#fragment`) written in the
 * note `source` to a path in `files`, like `Resolver::resolve_markdown_from` of the core: a leading
 * `/` starts at the vault root; any other path is relative to the folder of `source` first, so a
 * sibling wins over a file of the same name elsewhere. A path without `./` or `../` that names no
 * file there resolves as the wikilink of that text does.
 */
export function resolveMarkdownPath(
  path: string,
  files: readonly string[],
  source: string,
): string | null {
  const unified = path.trim().replace(/\\/g, "/");
  if (!unified.startsWith("/")) {
    const joined = join(source, unified);
    const found = joined === null ? null : atPath(joined, lookupOf(files), source);
    if (found !== null || isRelative(unified)) return found;
  }
  return resolveWikilink(unified, files, source);
}

/** `note.md` and `note` for a name without a Markdown extension, else the name alone. */
function candidateNames(note: string): string[] {
  return isMarkdownPath(note) ? [note] : [`${note}.md`, note];
}

/** The file at the vault path `path`, exact first, then ignoring case. */
function atPath(path: string, files: FileLookup, source: string): string | null {
  const names = candidateNames(path);
  for (const name of names) {
    const hits = files.exact(name);
    if (hits.length > 0) return pick(hits, files, source);
  }
  for (const name of names) {
    const hits = files.ignoringCase(name);
    if (hits.length > 0) return pick(hits, files, source);
  }
  return null;
}

/** An exact path first, then the path ignoring case, then the path or basename anywhere. */
function find(note: string, files: FileLookup, source: string | null): string | null {
  const names = candidateNames(note);
  for (const name of names) {
    const hits = files.exact(name);
    if (hits.length > 0) return pick(hits, files, source);
  }
  for (const name of names) {
    const exact = files.ignoringCase(name);
    if (exact.length > 0) return pick(exact, files, source);
    // "folder/Note" or "Note": the path or basename anywhere in the vault.
    const suffix = files.below(name);
    if (suffix.length > 0) return pick(suffix, files, source);
  }
  return null;
}

/** The only hit; of several, the one nearest to `source` when no other is as near. */
function pick(hits: readonly string[], files: FileLookup, source: string | null): string | null {
  if (hits.length === 1) return hits[0];
  if (!source) return null;
  const ranked = hits
    .map((file) => ({ file, steps: distance(files.foldOf(source), files.foldOf(file)) }))
    .sort((a, b) => a.steps - b.steps);
  return ranked[0].steps < ranked[1].steps ? ranked[0].file : null;
}

/** True for `.`, `..` and paths starting with `./` or `../`. */
export function isRelative(path: string): boolean {
  return path === "." || path === ".." || path.startsWith("./") || path.startsWith("../");
}

/** `path` relative to the folder of the note `source`; null when it leaves the vault. */
export function join(source: string, path: string): string | null {
  const slash = source.lastIndexOf("/");
  const parts: string[] = [];
  for (const part of `${slash >= 0 ? source.slice(0, slash) : ""}/${path}`.split("/")) {
    if (part === "" || part === ".") continue;
    if (part === "..") {
      if (parts.pop() === undefined) return null;
    } else {
      parts.push(part);
    }
  }
  return parts.join("/");
}

/**
 * Folder steps from the folder of `source` to the folder of `file` (both folded): up to their
 * common folder, then down.
 */
function distance(source: string, file: string): number {
  const folders = (p: string): string[] => p.split("/").slice(0, -1);
  const from = folders(source);
  const to = folders(file);
  let common = 0;
  while (common < from.length && common < to.length && from[common] === to[common]) common++;
  return from.length + to.length - 2 * common;
}
