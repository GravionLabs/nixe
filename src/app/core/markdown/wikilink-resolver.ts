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
    return path === null ? null : atPath(path, files, source);
  }
  return find(note, files, source ?? null);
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
    const found = joined === null ? null : atPath(joined, files, source);
    if (found !== null || isRelative(unified)) return found;
  }
  return resolveWikilink(unified, files, source);
}

/** `note.md` and `note` for a name without a Markdown extension, else the name alone. */
function candidateNames(note: string): string[] {
  return isMarkdownPath(note) ? [note] : [`${note}.md`, note];
}

/** The byte-identical path alone, else every file whose path equals `name` in NFC. */
function exactHits(name: string, files: readonly string[]): string[] {
  if (files.includes(name)) return [name];
  const wanted = nfc(name);
  return files.filter((f) => nfc(f) === wanted);
}

/** The file at the vault path `path`, exact first, then ignoring case. */
function atPath(path: string, files: readonly string[], source: string): string | null {
  const names = candidateNames(path);
  for (const name of names) {
    const hits = exactHits(name, files);
    if (hits.length > 0) return pick(hits, source);
  }
  for (const name of names) {
    const lower = fold(name);
    const hits = files.filter((f) => fold(f) === lower);
    if (hits.length > 0) return pick(hits, source);
  }
  return null;
}

/** An exact path first, then the path ignoring case, then the path or basename anywhere. */
function find(note: string, files: readonly string[], source: string | null): string | null {
  const names = candidateNames(note);
  for (const name of names) {
    const hits = exactHits(name, files);
    if (hits.length > 0) return pick(hits, source);
  }
  for (const name of names) {
    const lower = fold(name);
    const exact = files.filter((f) => fold(f) === lower);
    if (exact.length > 0) return pick(exact, source);
    // "folder/Note" or "Note": the path or basename anywhere in the vault.
    const suffix = files.filter((f) => fold(f).endsWith(`/${lower}`));
    if (suffix.length > 0) return pick(suffix, source);
  }
  return null;
}

/** The only hit; of several, the one nearest to `source` when no other is as near. */
function pick(hits: readonly string[], source: string | null): string | null {
  if (hits.length === 1) return hits[0];
  if (!source) return null;
  const ranked = hits
    .map((file) => ({ file, steps: distance(source, file) }))
    .sort((a, b) => a.steps - b.steps);
  return ranked[0].steps < ranked[1].steps ? ranked[0].file : null;
}

/** True for `.`, `..` and paths starting with `./` or `../`. */
function isRelative(path: string): boolean {
  return path === "." || path === ".." || path.startsWith("./") || path.startsWith("../");
}

/** `path` relative to the folder of the note `source`, folded; null when it leaves the vault. */
function join(source: string, path: string): string | null {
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

/** Folder steps from the folder of `source` to the folder of `file`: up to their common folder, then down. */
function distance(source: string, file: string): number {
  const folders = (p: string): string[] => fold(p).split("/").slice(0, -1);
  const from = folders(source);
  const to = folders(file);
  let common = 0;
  while (common < from.length && common < to.length && from[common] === to[common]) common++;
  return from.length + to.length - 2 * common;
}
