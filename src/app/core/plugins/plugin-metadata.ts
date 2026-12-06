import { splitFrontmatter } from "../markdown/frontmatter";

export interface CachePoint {
  /** 0-based. */
  line: number;
  col: number;
  /** In UTF-16 units from the start of the note. */
  offset: number;
}

export interface CachePosition {
  start: CachePoint;
  end: CachePoint;
}

export interface LinkCache {
  /** The target as written, with `#heading`; that of a Markdown link is decoded. */
  link: string;
  original: string;
  displayText: string;
  position: CachePosition;
}

export interface TagCache {
  /** With the `#`. */
  tag: string;
  position: CachePosition;
}

export interface HeadingCache {
  heading: string;
  level: number;
  position: CachePosition;
}

/** The part of Obsidian's `CachedMetadata` that Nixe maps; a list that would be empty is missing. */
export interface CachedMetadata {
  links?: LinkCache[];
  embeds?: LinkCache[];
  /** The tags of the text; those of the frontmatter are in `frontmatter`. */
  tags?: TagCache[];
  headings?: HeadingCache[];
  frontmatter?: Record<string, unknown>;
  frontmatterPosition?: CachePosition;
}

const HEADING = /^ {0,3}(#{1,6})[ \t]+(.*?)(?:[ \t]+#+)?[ \t]*$/;
const WIKILINK = /(!?)\[\[([^[\]]+)\]\]/g;
const MARKDOWN_LINK = /(!?)\[([^[\]]*)\]\((<[^<>]*>|[^\s()<>]+)(?:[ \t]+(?:"[^"]*"|'[^']*'))?\)/g;
const TAG = /(?<=^|[\s([{"'])#([\p{L}\p{N}_\-/]+)/gu;
const INLINE_CODE = /(?<!`)(`+)(?!`).*?(?<!`)\1(?!`)/g;

const blank = (text: string) => " ".repeat(text.length);

/** The metadata of a note; code and `%%comments%%` hold no links, tags or headings. */
export function noteMetadata(text: string): CachedMetadata {
  const links: LinkCache[] = [];
  const embeds: LinkCache[] = [];
  const tags: TagCache[] = [];
  const headings: HeadingCache[] = [];
  const result: CachedMetadata = {};

  // A byte order mark counts as a column, but is not part of the first line.
  const lines = text.replace(/^﻿/, " ").split("\n");
  let first = 0;
  const fm = splitFrontmatter(text);
  if (fm.present) {
    first = lines.findIndex((l, i) => i > 0 && /^(?:---[ \t]*|\.\.\.)\r?$/.test(l)) + 1;
    if (fm.error === null) {
      const closing = lines[first - 1]!.replace(/\r$/, "").length;
      const before = lines.slice(0, first - 1).reduce((sum, l) => sum + l.length + 1, 0);
      result.frontmatter = fm.data;
      result.frontmatterPosition = {
        start: { line: 0, col: 0, offset: 0 },
        end: { line: first - 1, col: closing, offset: before + closing },
      };
    }
  }

  let offset = 0;
  let fence: string | null = null;
  let comment = false;
  for (const [number, raw] of lines.entries()) {
    const start = offset;
    offset += raw.length + 1;
    if (number < first) continue;
    const line = raw.replace(/\r$/, "");

    const mark = /^[ \t>]*(?:(?:[-*+]|\d+[.)])[ \t]+)?(`{3,}|~{3,})(.*)$/.exec(line);
    if (fence !== null) {
      if (mark && mark[1]!.startsWith(fence) && mark[2]!.trim() === "") fence = null;
      continue;
    }
    if (comment) {
      comment = !line.includes("%%");
      continue;
    }
    if (mark && !(mark[1]!.startsWith("`") && mark[2]!.includes("`"))) {
      fence = mark[1]!;
      continue;
    }

    let rest = line.replace(INLINE_CODE, blank).replace(/%%.*?%%/g, blank);
    if (/^ {0,3}%%/.test(rest)) {
      comment = true;
      continue;
    }

    const at = (from: number, length: number): CachePosition => ({
      start: { line: number, col: from, offset: start + from },
      end: { line: number, col: from + length, offset: start + from + length },
    });

    const heading = /^ {0,3}#/.test(rest) ? HEADING.exec(line) : null;
    if (heading?.[2]) {
      const from = line.indexOf("#");
      headings.push({
        heading: heading[2],
        level: heading[1]!.length,
        position: at(from, line.trimEnd().length - from),
      });
    }

    const found: { embed: boolean; link: LinkCache }[] = [];
    const add = (embed: boolean, link: string, display: string, from: number, length: number) =>
      found.push({
        embed,
        link: {
          link,
          original: line.slice(from, from + length),
          displayText: display,
          position: at(from, length),
        },
      });
    // Every link is blanked: `[[#Heading]]` and `(#heading)` hold no tag.
    rest = rest.replace(WIKILINK, (match: string, bang: string, inner: string, from: number) => {
      const pipe = inner.indexOf("|");
      // In a table the `|` is escaped.
      const target = (pipe < 0 ? inner : inner.slice(0, pipe).replace(/\\$/, "")).trim();
      const alias = pipe < 0 ? "" : inner.slice(pipe + 1).trim();
      // `[[_TOC_]]` is the table of contents of Azure DevOps.
      if (target && target.toLowerCase() !== "_toc_")
        add(bang === "!", target, alias || target, from, match.length);
      return blank(match);
    });
    rest = rest.replace(
      MARKDOWN_LINK,
      (match: string, bang: string, label: string, dest: string, from: number) => {
        const target = decoded(dest.startsWith("<") ? dest.slice(1, -1) : dest);
        if (target && !/^(?:[a-z][a-z0-9+.-]+:|\/\/)/i.test(target))
          add(bang === "!", target, label, from, match.length);
        const open = bang.length + label.length + 2;
        return match.slice(0, open) + blank(match.slice(open));
      },
    );
    found.sort((a, b) => a.link.position.start.col - b.link.position.start.col);
    for (const { embed, link } of found) (embed ? embeds : links).push(link);

    for (const match of rest.matchAll(TAG)) {
      const name = match[1]!.replace(/[-/]+$/, "");
      if (!/[^\p{N}\-/_]/u.test(name) || name.split("/").includes("")) continue;
      tags.push({ tag: `#${name}`, position: at(match.index, name.length + 1) });
    }
  }

  if (links.length > 0) result.links = links;
  if (embeds.length > 0) result.embeds = embeds;
  if (tags.length > 0) result.tags = tags;
  if (headings.length > 0) result.headings = headings;
  return result;
}

function decoded(target: string): string {
  try {
    return decodeURIComponent(target);
  } catch {
    return target;
  }
}
