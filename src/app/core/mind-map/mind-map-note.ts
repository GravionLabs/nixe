import type { MindMapNode } from "../file/backend";
import { linkTarget } from "../editor/completion-core";
import { basename, joinPath, toSlashes } from "../markdown/paths";
import { resolveWikilink } from "../markdown/wikilink-resolver";

/**
 * What Mermaid or the label renderer would read as syntax: the end of the string, a Markdown string,
 * an entity, HTML, a directive, a style, math and Markdown emphasis. Written as `#<code>;`.
 */
const SPECIAL = /["#`<>&%:$\\*_~]/gu;

function mermaidLabel(label: string): string {
  const text = label.replace(/\s+/gu, " ").trim();
  // Mermaid has no empty string: an empty heading is a blank one.
  return text.replace(SPECIAL, (c) => `#${c.charCodeAt(0)};`) || " ";
}

/** The `mindmap` of the whole tree, folded branches included: every node as `id["label"]`. */
export function toMermaid(tree: MindMapNode): string {
  const lines = ["mindmap"];
  let id = 0;
  const walk = (node: MindMapNode, level: number): void => {
    lines.push(`${"  ".repeat(level)}n${id++}["${mermaidLabel(node.label)}"]`);
    for (const child of node.children) walk(child, level + 1);
  };
  walk(tree, 1);
  return lines.join("\n");
}

/** Where the note of a mind map goes, for its links. */
export interface NotePlace {
  readonly vault: string;
  /** The absolute path of the new note. */
  readonly note: string;
  /** The files of the vault, relative to it. */
  readonly files: readonly string[];
}

/** The absolute paths of the notes of the tree, each once, in reading order. */
function notesOf(tree: MindMapNode): string[] {
  const found = new Set<string>();
  const walk = (node: MindMapNode): void => {
    if (node.rootPath !== null && node.path !== null) found.add(joinPath(node.rootPath, node.path));
    node.children.forEach(walk);
  };
  walk(tree);
  return [...found];
}

const stem = (path: string): string =>
  basename(path).replace(/\.(md|markdown|mdown|mkd|mdx)$/iu, "");

/** Plain text in Markdown: no link, tag, emphasis or HTML. */
const plain = (text: string): string => text.replace(/[\\`*_[\]<>#~$=%|^]/gu, "\\$&");

/** A Markdown link, for a name that holds characters a wikilink cannot. */
function markdownLink(from: string, to: string): string {
  const base = from.split("/").slice(0, -1);
  const target = to.split("/");
  let common = 0;
  while (common < base.length && common < target.length - 1 && base[common] === target[common])
    common++;
  const path = [...Array<string>(base.length - common).fill(".."), ...target.slice(common)];
  const encoded = path.map((part) =>
    encodeURIComponent(part).replace(/[()]/gu, (c) => (c === "(" ? "%28" : "%29")),
  );
  return `[${plain(stem(to))}](${encoded.join("/")})`;
}

/**
 * One list entry per note of the tree. A note outside the vault (another root of the workspace) is
 * named without a link: a wikilink does not cross roots.
 */
function noteList(tree: MindMapNode, place: NotePlace): string[] {
  const vault = `${toSlashes(place.vault).replace(/\/$/u, "")}/`;
  const own = toSlashes(place.note).slice(vault.length);
  const notes = notesOf(tree);
  const inVault = notes.filter((p) => p.startsWith(vault)).map((p) => p.slice(vault.length));
  // The new note counts too: it must not take the link of a note of the same name.
  const files = [...new Set([...place.files, ...inVault, own])];
  return notes.map((absolute) => {
    if (!absolute.startsWith(vault)) return `- ${plain(stem(absolute))}`;
    const path = absolute.slice(vault.length);
    if (/[#|^[\]]/u.test(path)) return `- ${markdownLink(own, path)}`;
    const short = linkTarget(path, "shortest", null, files);
    const target = resolveWikilink(short, files) === path ? short : path;
    return `- [[${target}]]`;
  });
}

/** The text of the saved note: the diagram, then the links to its notes under `heading`. */
export function mindMapNote(tree: MindMapNode, heading: string, place: NotePlace): string {
  const links = noteList(tree, place);
  const section = links.length > 0 ? `\n## ${heading}\n\n${links.join("\n")}\n` : "";
  return `\`\`\`mermaid\n${toMermaid(tree)}\n\`\`\`\n${section}`;
}

/** `<topic> mind map`, without what a file name cannot hold. */
export function mindMapNoteStem(topic: string): string {
  const clean = topic
    .replace(/[\\/:*?"<>|#^[\]\p{Cc}]/gu, " ")
    .replace(/\s+/gu, " ")
    .trim();
  // A dot at the start would hide the note.
  const name = Array.from(clean.replace(/^\.+/u, "").trim()).slice(0, 80).join("").trim();
  return `${name || "Untitled"} mind map`;
}
