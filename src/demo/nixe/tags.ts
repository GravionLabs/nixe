// The tags of the demo vault, as `tags` and `tag_tree` answer (src-tauri/src/index/tags.rs).
import { parse } from "yaml";

import type { TagCount, TagTreeRow } from "../../app/core/file/backend";
import type { DemoVault } from "./vault";

const INLINE = /(?:^|\s)#([A-Za-z][\w/-]*)/g;

const noteTexts = (vault: DemoVault): string[] =>
  vault.notes().map((note) => vault.read(`${vault.root}/${note.path}`));

const inline = (text: string): string[] => [...text.matchAll(INLINE)].map((m) => m[1]!);

/** The `tags:` or `tag:` of the frontmatter, a list or one text with several. */
function listed(text: string): string[] {
  const frontmatter = /^---\n([\s\S]*?)\n---\n/.exec(text)?.[1];
  const data = (frontmatter ? parse(frontmatter) : null) as Record<string, unknown> | null;
  return Object.entries(data ?? {})
    .filter(([key]) => /^tags?$/i.test(key))
    .flatMap(([, value]) => (typeof value === "string" ? value.split(/[,\s]+/) : [value].flat()))
    .filter((tag) => typeof tag === "string" || typeof tag === "number")
    .map((tag) => String(tag).replace(/^#+/, ""))
    .filter((tag) => tag !== "");
}

/** The tags written in the text of the notes, most used first. */
function tagCounts(vault: DemoVault): TagCount[] {
  const counts = new Map<string, number>();
  for (const text of noteTexts(vault)) {
    for (const tag of new Set(inline(text))) counts.set(tag, (counts.get(tag) ?? 0) + 1);
  }
  return [...counts]
    .map(([tag, count]) => ({ tag, count }))
    .sort((a, b) => b.count - a.count || a.tag.localeCompare(b.tag));
}

/** Byte order, as Rust compares strings: by code point, not by UTF-16 unit. */
function byteOrder(a: string, b: string): number {
  const left = [...a];
  const right = [...b];
  for (let i = 0; i < Math.min(left.length, right.length); i++) {
    const difference = left[i]!.codePointAt(0)! - right[i]!.codePointAt(0)!;
    if (difference) return difference;
  }
  return left.length - right.length;
}

/** Every tag and every parent of a nested tag, a parent before its children. */
function tagTree(vault: DemoVault): TagTreeRow[] {
  interface Row {
    written?: string;
    /** The first tag below this one and this one's spelling in it. */
    child?: [string, string];
    exact: Set<number>;
    all: Set<number>;
  }
  const rows = new Map<string, Row>();
  const row = (tag: string): Row => {
    const key = tag.toLowerCase();
    const found = rows.get(key) ?? { exact: new Set<number>(), all: new Set<number>() };
    rows.set(key, found);
    return found;
  };
  noteTexts(vault).forEach((text, note) => {
    // The core takes no trailing `-` or `/` as part of an inline tag.
    const written = [...listed(text), ...inline(text).map((tag) => tag.replace(/[-/]+$/, ""))];
    for (const tag of written) {
      const own = row(tag);
      if (own.written === undefined || byteOrder(tag, own.written) < 0) own.written = tag;
      own.exact.add(note);
      own.all.add(note);
      for (const { index } of tag.matchAll(/\//g)) {
        const parent = tag.slice(0, index);
        if (parent === "" || parent.endsWith("/")) continue;
        const above = row(parent);
        if (!above.child || byteOrder(tag, above.child[0]) < 0) above.child = [tag, parent];
        above.all.add(note);
      }
    }
  });
  return [...rows]
    .sort(([a], [b]) => byteOrder(a, b))
    .map(([, { written, child, exact, all }]) => ({
      tag: written ?? child![1],
      count: exact.size,
      total: all.size,
    }));
}

/** The answers of the demo backend about tags. */
export const tagAnswers = (vault: DemoVault) => ({
  tags: (): TagCount[] => tagCounts(vault),
  tag_tree: (): TagTreeRow[] => tagTree(vault),
});
