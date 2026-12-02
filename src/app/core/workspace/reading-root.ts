import { basename, toSlashes } from "../markdown/paths";

/** A document named by its root and its path relative to that root. */
export interface RootedPath {
  /** The name of the root: the vault folder or a further root. */
  readonly root: string;
  /** The path below the root, with slashes. */
  readonly rel: string;
}

/**
 * The root name and the path relative to it of a document (an EPUB book, a PDF): the vault of the
 * window or a further root (the core reads no document from anywhere else), the deepest one that
 * holds it. The reading position is always kept in the vault of the window, so a document of a
 * further root is named by that root. `null` for any other path.
 */
export function locateInRoots(
  path: string,
  vault: string | null,
  extraRoots: readonly { readonly name: string; readonly dirPath: string | null }[],
): RootedPath | null {
  const file = toSlashes(path);
  const roots: { name: string; dir: string }[] = [];
  if (vault) roots.push({ name: basename(vault), dir: toSlashes(vault) });
  for (const node of extraRoots) {
    if (node.dirPath) roots.push({ name: node.name, dir: toSlashes(node.dirPath) });
  }
  const hit = roots
    .map((r) => ({ name: r.name, dir: r.dir.replace(/\/$/, "") }))
    .filter((r) => file.startsWith(`${r.dir}/`))
    .sort((a, b) => b.dir.length - a.dir.length)[0];
  return hit ? { root: hit.name, rel: file.slice(hit.dir.length + 1) } : null;
}

/**
 * The absolute folder of the root named `name`: the vault of the window or a further root; `null`
 * for a name that is neither (the inverse of `locateInRoots`).
 */
export function rootDirOf(
  name: string,
  vault: string | null,
  extraRoots: readonly { readonly name: string; readonly dirPath: string | null }[],
): string | null {
  if (vault && basename(vault) === name) return toSlashes(vault).replace(/\/$/, "");
  const node = extraRoots.find((r) => r.name === name && r.dirPath);
  return node?.dirPath ? toSlashes(node.dirPath).replace(/\/$/, "") : null;
}

/** The key of the position file of a document: the root name and the relative path. */
export function positionKey(root: string, relPath: string): string {
  return `${root}:${relPath}`;
}
