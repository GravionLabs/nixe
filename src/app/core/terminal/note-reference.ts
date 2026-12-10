import { toSlashes } from "../markdown/paths";

/**
 * Characters an agent CLI splits a reference on or reads as syntax: whitespace, quotes, the
 * backslash and the characters a shell treats specially. A path with one of them is quoted.
 */
const NEEDS_QUOTES = /[\s"'`\\$&|;<>(){}[\]*?!#,]/u;

/**
 * The reference of a vault-relative path for an agent (#1362): `@path ` with a trailing space and no
 * Enter, quoted (`@"Folder/My note.md" `) when the path has a character the agents split on.
 */
export function noteReference(relative: string): string {
  if (!NEEDS_QUOTES.test(relative)) return `@${relative} `;
  return `@"${relative.replace(/["\\]/gu, (c) => `\\${c}`)}" `;
}

/** The path of `file` relative to the vault root `root`, with `/`; null outside the vault. */
export function vaultRelative(root: string | null, file: string | null): string | null {
  if (!root || !file) return null;
  const prefix = `${toSlashes(root).replace(/\/+$/u, "")}/`;
  const path = toSlashes(file);
  return path.startsWith(prefix) && path.length > prefix.length ? path.slice(prefix.length) : null;
}
