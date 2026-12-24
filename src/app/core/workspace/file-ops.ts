/** Pure helpers of the file operations (#69). */

import { isRelative, join, parseWikilinkTarget } from "../markdown/wikilink-resolver";

const INVALID_NAME_CHARS = /[\\:*?"<>|#^[\]]/gu;

/** `Untitled.md`, then `Untitled 1.md`, `Untitled 2.md` … the first name not in `taken` (case-insensitive). */
export function uniqueName(taken: Iterable<string>, stem: string, ext: string): string {
  const lower = new Set([...taken].map((n) => n.toLowerCase()));
  let name = `${stem}${ext}`;
  for (let n = 1; lower.has(name.toLowerCase()); n++) name = `${stem} ${n}${ext}`;
  return name;
}

export interface LinkedNote {
  folder: string;
  name: string;
  /** Set for a relative link: `folder` is where it points, so "" is the vault root. */
  relative?: true;
}

/**
 * The vault-relative folder and the file name of a note created from a wikilink target.
 * Characters that are invalid in file names are dropped; null when nothing is left.
 *
 * With `source`, a target starting with `./` or `../` leads from the folder of that note, as
 * `resolveWikilink` reads it: `source` is vault-relative, or null for a note outside the vault.
 * "outside" when such a target leaves the vault. Else `.` and `..` are dropped.
 */
export function noteFromLinkTarget(
  target: string,
  source?: string | null,
): LinkedNote | "outside" | null {
  const link = parseWikilinkTarget(target).note;
  const relative = source !== undefined && isRelative(link);
  const parts = link
    .split("/")
    .map((part) => {
      if (part === "." || part === "..") return relative ? part : "";
      const clean = part.replace(INVALID_NAME_CHARS, "").trim();
      return clean === "." || clean === ".." ? "" : clean;
    })
    .filter(Boolean);
  const last = parts.pop();
  if (!last || last === "." || last === "..") return null;
  const name = /\.md$/iu.test(last) ? last : `${last}.md`;
  if (!relative) return { folder: parts.join("/"), name };
  // Only the target is cleaned: the folders of the source note are kept as they are.
  const path = source === null ? null : join(source, [...parts, name].join("/"));
  if (path === null) return "outside";
  return { folder: path.slice(0, Math.max(path.lastIndexOf("/"), 0)), name, relative: true };
}

/**
 * Throws, naming them, when `name` holds a character that a link reads as a heading, a block or
 * its own bracket. Only for a new name: an entry that has one can still be renamed and moved.
 */
export function refuseLinkChars(name: string): void {
  if (/[#^[\]]/u.test(name))
    throw new Error(
      $localize`:@@workspace.error.linkCharsInName:A name cannot contain #, ^, [ or ], because links to it would break.`,
    );
}

/**
 * The name typed for a rename: trimmed, without separators; a note keeps its extension when none is
 * typed. Null when it is not a file name; throws when a new name would break links.
 */
export function renamedName(oldName: string, typed: string): string | null {
  const name = typed.trim();
  if (!name || name === "." || name === ".." || /[\\/:*?"<>|]/u.test(name)) return null;
  const ext = /^.+(\.[^./\\]+)$/u.exec(oldName)?.[1] ?? "";
  const full = /\.md$/iu.test(ext) && !/\.[^.]+$/u.test(name) ? name + ext : name;
  if (full !== oldName) refuseLinkChars(full);
  return full;
}

/** `path` after `from` was renamed to `to`; unchanged when it is not `from` or below it. */
export function remapPath(path: string, from: string, to: string): string {
  if (path === from) return to;
  return path.startsWith(`${from}/`) ? to + path.slice(from.length) : path;
}

/** The entries to move: those inside another selected folder travel with it and are dropped. */
export function topLevelPaths(paths: readonly string[]): string[] {
  const unique = [...new Set(paths)];
  return unique.filter((p) => !unique.some((q) => q !== p && p.startsWith(`${q}/`)));
}

export interface PlannedMove {
  from: string;
  to: string;
}

/**
 * The moves that bring `sources` into the folder `dir`. An entry already in `dir` stays. Throws
 * when a folder would go into itself, or when two entries would end up with the same name.
 */
export function planMove(sources: readonly string[], dir: string): PlannedMove[] {
  const moves: PlannedMove[] = [];
  const names = new Set<string>();
  for (const from of topLevelPaths(sources)) {
    if (dir === from || dir.startsWith(`${from}/`))
      throw new Error(
        $localize`:@@workspace.error.moveIntoItself:A folder cannot be moved into itself.`,
      );
    const slash = from.lastIndexOf("/");
    if (from.slice(0, slash) === dir) continue;
    const name = from.slice(slash + 1);
    if (names.has(name.toLowerCase()))
      throw new Error(
        $localize`:@@workspace.error.moveAmbiguous:Not moved: more than one entry is named ${name}:name:.`,
      );
    names.add(name.toLowerCase());
    moves.push({ from, to: `${dir}/${name}` });
  }
  return moves;
}

/** A YAML scalar that a parser reads back as the same text: plain when it is safe, else double-quoted. */
function yamlText(text: string): string {
  return /^[A-Za-z0-9_][A-Za-z0-9_ .\-/]*$/.test(text) &&
    !text.endsWith(" ") &&
    !/^(true|false|null|yes|no|on|off|~)$/i.test(text) &&
    Number.isNaN(Number(text))
    ? text
    : JSON.stringify(text);
}

/**
 * The text of the base of a folder (#1020): `filters: file.inFolder("<folder>")` and one table view
 * that orders `file.name` and then `properties`. `folder` is vault-relative.
 */
export function folderBase(folder: string, properties: readonly string[]): string {
  const filter = `file.inFolder(${JSON.stringify(folder)})`;
  const plain =
    !/[:#'"\\[\]{}&*!|>%@`,]/.test(folder) && !folder.startsWith(" ") && !folder.endsWith(" ");
  const order = ["file.name", ...properties].map((p) => `      - ${yamlText(p)}`);
  return [
    `filters: ${plain ? filter : JSON.stringify(filter)}`,
    "views:",
    "  - type: table",
    "    name: Table",
    "    order:",
    ...order,
    "",
  ].join("\n");
}
