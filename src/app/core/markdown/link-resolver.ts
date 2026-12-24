import { dirname, isAbsolutePath, isMarkdownPath, joinPath } from "./paths";
import { resolveMarkdownPath } from "./wikilink-resolver";
import { vaultRelative } from "../terminal/note-reference";

export type LinkTarget =
  | { kind: "none" }
  | { kind: "anchor"; anchor: string }
  | { kind: "external"; url: string }
  /** `fileUrl`: written as a `file:` URL, which names a file on disk and nothing else. */
  | { kind: "local"; path: string; anchor: string | null; fileUrl?: boolean };

const SCHEME_RE = /^([a-z][a-z0-9+.-]*):/i;
const EXTERNAL_SCHEMES = new Set(["http", "https", "mailto", "tel"]);

function safeDecode(s: string): string {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
}

/** Classifies the raw href of a clicked link. */
export function classifyHref(href: string | null | undefined): LinkTarget {
  const raw = (href ?? "").trim();
  if (!raw) return { kind: "none" };
  if (raw.startsWith("#")) return { kind: "anchor", anchor: safeDecode(raw.slice(1)) };

  const scheme = raw.match(SCHEME_RE)?.[1]?.toLowerCase();
  // A single letter "scheme" is a Windows drive letter (C:/…).
  if (scheme && scheme.length > 1) {
    if (EXTERNAL_SCHEMES.has(scheme)) return { kind: "external", url: raw };
    if (scheme === "file") {
      const path = safeDecode(raw.replace(/^file:\/\//i, "").replace(/^\/([A-Za-z]:)/, "$1"));
      return { kind: "local", path, anchor: null, fileUrl: true };
    }
    return { kind: "none" }; // javascript:, data:, … are ignored
  }

  const hashIdx = raw.indexOf("#");
  const pathPart = (hashIdx >= 0 ? raw.slice(0, hashIdx) : raw).replace(/\?.*$/, "");
  const anchor = hashIdx >= 0 ? safeDecode(raw.slice(hashIdx + 1)) || null : null;
  if (!pathPart) return anchor ? { kind: "anchor", anchor } : { kind: "none" };
  return { kind: "local", path: pathPart, anchor };
}

/**
 * Candidate spellings for a (still URL-encoded) link path.
 * Azure DevOps wiki links encode spaces as "-" and real hyphens as "%2D";
 * in wiki repositories the files keep that encoding ("Q%2DA.md").
 */
export function nameVariants(encoded: string): string[] {
  const plain = safeDecode(encoded);
  const ado = safeDecode(encoded.replace(/-/g, " "));
  return [...new Set([plain, ado, encoded])];
}

export interface ResolveContext {
  /** Absolute path of the currently displayed file. */
  currentFile: string;
  /** Root used for links starting with "/" (Azure DevOps wiki root). */
  wikiRoot: string;
  exists: (path: string) => Promise<boolean>;
  /** The open vault; with it a path resolves vault-wide, as in the index of the core. */
  vault?: VaultIndex | null;
}

export interface VaultIndex {
  /** Absolute vault root. */
  root: string | null;
  /** Vault-relative files. */
  files: readonly string[] | null;
}

/**
 * The file of the vault that the core resolves the still URL-encoded `linkPath` of the note
 * `currentFile` to (see `resolveMarkdownPath`), as an absolute path. Null without a vault, for a
 * note outside it, for a drive path and when the core resolves it to nothing.
 */
export function resolveVaultLink(
  linkPath: string,
  currentFile: string | null,
  vault: VaultIndex | null | undefined,
): string | null {
  if (!vault?.root || !vault.files || (isAbsolutePath(linkPath) && !linkPath.startsWith("/")))
    return null;
  const source = vaultRelative(vault.root, currentFile);
  if (source === null) return null;
  const found = resolveMarkdownPath(safeDecode(linkPath), vault.files, source);
  return found === null ? null : joinPath(vault.root, found);
}

/**
 * Resolves a local link path to an existing file, trying (in order):
 * relative/wiki-root/absolute bases × plain/ADO name variants × with/without ".md",
 * then anywhere in the vault (`resolveVaultLink`).
 */
export async function resolveLocalLink(
  linkPath: string,
  ctx: ResolveContext,
): Promise<string | null> {
  for (const candidate of localCandidates(linkPath, ctx)) {
    if (await ctx.exists(candidate)) return candidate;
  }
  const found = resolveVaultLink(linkPath, ctx.currentFile, ctx.vault);
  // The list of the vault may be older than the disk.
  return found !== null && (await ctx.exists(found)) ? found : null;
}

export function localCandidates(linkPath: string, ctx: Omit<ResolveContext, "exists">): string[] {
  const bases: string[] = [];
  if (linkPath.startsWith("/")) {
    bases.push(ctx.wikiRoot, ""); // wiki-root relative first, then real absolute path
  } else if (isAbsolutePath(linkPath)) {
    bases.push("");
  } else {
    bases.push(dirname(ctx.currentFile));
  }

  const result: string[] = [];
  for (const base of bases) {
    for (const name of nameVariants(linkPath)) {
      const full = joinPath(base, name);
      // Page names may contain dots ("v1.2 Release"), so ".md" is always tried first.
      if (!isMarkdownPath(full)) result.push(`${full}.md`);
      result.push(full);
    }
  }
  return [...new Set(result)];
}
