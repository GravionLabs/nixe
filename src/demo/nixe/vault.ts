// An in-memory vault for the demo backend (#400): files, a listing like `list_dir`, and the index the
// side panels need (links, backlinks, tags, search), no port of the Rust index, just enough to show.
import { parse } from "yaml";

import { isImagePath } from "../../app/core/markdown/paths";
import { cellText } from "../../app/features/bases/cell-text";
import type {
  Backlink,
  BaseCell,
  BaseResult,
  BaseSort,
  BaseView,
  DirEntry,
  GraphNode,
  IndexedLink,
  MindMap,
  MindMapNode,
  MindMapStart,
  NoteRecord,
  NoteSummary,
  PropertyCount,
  PropertyMatch,
  PropertyType,
  PropertyValueCount,
  SearchHit,
  TagCount,
  TaskFilter,
  TaskRow,
  VaultGraph,
} from "../../app/core/file/backend";

const WIKILINK = /(!?)\[\[([^\]|#^]+)(?:#([^\]|^]*))?(?:\^([^\]|]*))?(?:\|([^\]]*))?\]\]/g;
const TAG = /(?:^|\s)#([A-Za-z][\w/-]*)/g;

const dirname = (path: string): string => path.slice(0, Math.max(0, path.lastIndexOf("/")));
const basename = (path: string): string => path.slice(path.lastIndexOf("/") + 1);
const stem = (path: string): string => basename(path).replace(/\.md$/, "");

interface DemoBase {
  filters?: unknown;
  formulas?: unknown;
  properties?: Record<string, { displayName?: string }>;
  views?: {
    type?: string;
    name?: string;
    order?: string[];
    image?: string;
    imageAspectRatio?: number;
    cardSize?: number;
  }[];
}

/** The one filter the demo applies, that of the Links view: `type == "link"`. */
const TYPE_FILTER = /^type == "([^"]+)"$/;

function demoCell(value: unknown): BaseCell {
  if (value === undefined || value === null) return { type: null, value: null };
  if (Array.isArray(value)) return { type: "list", value };
  if (typeof value === "number") return { type: "number", value };
  if (typeof value === "boolean") return { type: "checkbox", value };
  return { type: "text", value };
}

export class DemoVault {
  /** Absolute path → text. */
  private readonly files = new Map<string, string>();
  private readonly dirs = new Set<string>();

  constructor(
    readonly root: string,
    notes: Record<string, string>,
    private readonly modified: number,
  ) {
    this.dirs.add(root);
    for (const [rel, text] of Object.entries(notes)) this.write(`${root}/${rel}`, text);
  }

  isFile(path: string): boolean {
    return this.files.has(path);
  }

  isDir(path: string): boolean {
    return this.dirs.has(path);
  }

  exists(path: string): boolean {
    return this.isFile(path) || this.isDir(path);
  }

  read(path: string): string {
    const text = this.files.get(path);
    if (text === undefined) throw `No such file: ${path}`;
    return text;
  }

  write(path: string, text: string): void {
    for (let dir = dirname(path); dir.length >= this.root.length; dir = dirname(dir)) {
      this.dirs.add(dir);
    }
    this.files.set(path, text);
  }

  makeDir(path: string): void {
    for (let dir = path; dir.length >= this.root.length; dir = dirname(dir)) this.dirs.add(dir);
  }

  /** Moves a file or a folder with everything in it; links in notes are not rewritten. */
  rename(from: string, to: string): void {
    if (!this.exists(from)) throw `No such file: ${from}`;
    if (this.exists(to)) throw `Exists already: ${to}`;
    const moved = (path: string): string | null =>
      path === from || path.startsWith(`${from}/`) ? to + path.slice(from.length) : null;
    for (const dir of Array.from(this.dirs)) {
      const next = moved(dir);
      if (next === null) continue;
      this.dirs.delete(dir);
      this.makeDir(next);
    }
    for (const [path, text] of Array.from(this.files)) {
      const next = moved(path);
      if (next === null) continue;
      this.files.delete(path);
      this.write(next, text);
    }
  }

  /** The vault-relative paths of all files. */
  relativeFiles(): string[] {
    return [...this.files.keys()].map((p) => p.slice(this.root.length + 1)).sort();
  }

  /** Like the file tree of the app: no hidden entries (`.agents/`), images in the inbox only. */
  listDir(path: string, inbox = "Inbox"): DirEntry[] {
    const entries: DirEntry[] = [];
    for (const dir of this.dirs) {
      if (dir !== path && dirname(dir) === path && !basename(dir).startsWith(".")) {
        entries.push({
          name: basename(dir),
          path: dir,
          isDir: true,
          hasOrder: false,
          modified: this.modified,
        });
      }
    }
    for (const file of this.files.keys()) {
      if (dirname(file) === path && !basename(file).startsWith(".")) {
        entries.push({
          name: basename(file),
          path: file,
          isDir: false,
          hasOrder: false,
          modified: this.modified,
        });
      }
    }
    return entries.filter((e) => path === `${this.root}/${inbox}` || !isImagePath(e.path));
  }

  /** Saves `url` as a link note in `folder`, or finds the note that holds it already. */
  clipLink(
    url: string,
    folder: string,
    tags: readonly string[],
    description: string | null,
  ): { path: string; created: boolean } {
    const address = new URL(url);
    for (const [path, text] of this.files) {
      if (text.split("\n").includes(`url: ${address.href}`)) return { path, created: false };
    }
    const name = `${address.hostname}${address.pathname}`.replace(/\/+$/, "").replaceAll("/", "-");
    const path = `${this.root}/${folder}/${name}.md`;
    const front = [
      "type: link",
      `url: ${address.href}`,
      `title: ${name}`,
      `tags: ${JSON.stringify(tags)}`,
      "saved: 2026-11-29T09:30:00Z",
      "status: unread",
      `site: ${address.hostname}`,
      ...(description ? [`description: ${JSON.stringify(description)}`] : []),
    ];
    this.write(path, `---\n${front.join("\n")}\n---\n\n## Notes\n`);
    return { path, created: true };
  }

  /** The link notes with text below `## Archive`, as `link_reader_notes` answers. */
  linkReaderNotes(): string[] {
    return this.notePaths().filter((path) => {
      const text = this.read(`${this.root}/${path}`);
      return (
        /^---\n(?:(?!---\n).*\n)*?type: link\n/.test(text) && /^## Archive\s*?\n\s*\S/m.test(text)
      );
    });
  }

  /** The folders below `path`, relative to it, without the hidden ones. */
  listFolders(path: string): string[] {
    const prefix = `${path}/`;
    return [...this.dirs]
      .filter((dir) => dir.startsWith(prefix))
      .map((dir) => dir.slice(prefix.length))
      .filter((rel) => !rel.split("/").some((part) => part.startsWith(".")))
      .sort();
  }

  private notePaths(): string[] {
    // The index knows no note of a hidden folder.
    return this.relativeFiles().filter((p) => p.endsWith(".md") && !/(^|\/)\./.test(p));
  }

  private title(rel: string): string {
    const text = this.files.get(`${this.root}/${rel}`) ?? "";
    const heading = /^#\s+(.+)$/m.exec(text.replace(/^---\n[\s\S]*?\n---\n/, ""));
    return heading ? heading[1]!.trim() : stem(rel);
  }

  /** The note a link target names, by path or by name; null when there is none. */
  resolve(target: string): string | null {
    const wanted = target.replace(/\.md$/, "");
    return (
      this.notePaths().find((p) => p.replace(/\.md$/, "") === wanted) ??
      this.notePaths().find((p) => stem(p) === basename(wanted)) ??
      null
    );
  }

  /**
   * The notes with the frontmatter property `key`, as `notes_by_property` answers: with `value`
   * those whose value equals it (case-insensitive) or, for a list, contains it.
   */
  notesByProperty(key: string, value: string | null): PropertyMatch[] {
    const wanted = value?.toLowerCase() ?? null;
    const matches = (v: unknown): boolean =>
      Array.isArray(v)
        ? v.some(matches)
        : (typeof v === "string" || typeof v === "number" || typeof v === "boolean") &&
          String(v).toLowerCase() === wanted;
    const out: PropertyMatch[] = [];
    for (const path of this.notePaths()) {
      const frontmatter = /^---\n([\s\S]*?)\n---\n/.exec(this.read(`${this.root}/${path}`));
      const data = (frontmatter ? parse(frontmatter[1]!) : null) as Record<string, unknown> | null;
      const found = Object.entries(data ?? {}).find(([k]) => k.toLowerCase() === key.toLowerCase());
      if (!found || (wanted !== null && !matches(found[1]))) continue;
      out.push({ path, title: this.title(path), value: found[1] });
    }
    return out;
  }

  /** The frontmatter of the notes in `folder` (and below) as `[path, data]`. */
  private frontmatters(folder: string | null): [string, Record<string, unknown>][] {
    const dir = (folder ?? "").replace(/^\/+|\/+$/g, "");
    const out: [string, Record<string, unknown>][] = [];
    for (const path of this.notePaths()) {
      if (dir !== "" && !path.startsWith(`${dir}/`)) continue;
      const frontmatter = /^---\n([\s\S]*?)\n---\n/.exec(this.read(`${this.root}/${path}`));
      const data = (frontmatter ? parse(frontmatter[1]!) : null) as Record<string, unknown> | null;
      if (data && typeof data === "object") out.push([path, data]);
    }
    return out;
  }

  properties(folder: string | null): PropertyCount[] {
    const found = new Map<string, { name: string; notes: Set<string>; types: Set<PropertyType> }>();
    for (const [path, data] of this.frontmatters(folder)) {
      for (const [key, value] of Object.entries(data)) {
        const entry = found.get(key.toLowerCase()) ?? {
          name: key,
          notes: new Set<string>(),
          types: new Set<PropertyType>(),
        };
        entry.notes.add(path);
        entry.types.add(propertyType(value));
        found.set(key.toLowerCase(), entry);
      }
    }
    return [...found.values()]
      .map((e) => ({
        name: e.name,
        count: e.notes.size,
        type: e.types.size === 1 ? [...e.types][0]! : ("text" as const),
      }))
      .sort(
        (a, b) =>
          b.count - a.count ||
          a.name.toLowerCase().localeCompare(b.name.toLowerCase()) ||
          a.name.localeCompare(b.name),
      );
  }

  propertyValues(name: string, folder: string | null): PropertyValueCount[] {
    const counts = new Map<string, Set<string>>();
    for (const [path, data] of this.frontmatters(folder)) {
      for (const [key, value] of Object.entries(data)) {
        if (key.toLowerCase() !== name.toLowerCase()) continue;
        for (const item of Array.isArray(value) ? value : [value]) {
          if (item === null || item === undefined || item === "") continue;
          const text = typeof item === "string" ? item : JSON.stringify(item);
          counts.set(text, (counts.get(text) ?? new Set<string>()).add(path));
        }
      }
    }
    return [...counts]
      .map(([value, notes]) => ({ value, count: notes.size }))
      .sort((a, b) => b.count - a.count || (a.value < b.value ? -1 : a.value > b.value ? 1 : 0))
      .slice(0, 200);
  }

  notes(): NoteSummary[] {
    return this.notePaths().map((path) => ({ path, title: this.title(path), aliases: [] }));
  }

  links(rel: string): IndexedLink[] {
    const text = this.files.get(`${this.root}/${rel}`) ?? "";
    const lines = text.split("\n");
    const out: IndexedLink[] = [];
    lines.forEach((line, i) => {
      for (const m of line.matchAll(WIKILINK)) {
        out.push({
          target: m[2]!.trim(),
          heading: m[3] ?? null,
          block: m[4] ?? null,
          alias: m[5] ?? null,
          kind: m[1] ? "embed" : "link",
          resolved: this.resolve(m[2]!.trim()),
          line: i + 1,
        });
      }
    });
    return out;
  }

  meta(rel: string): NoteRecord | null {
    if (!this.files.has(`${this.root}/${rel}`)) return null;
    return { path: rel, title: this.title(rel), links: this.links(rel) };
  }

  backlinks(rel: string): Backlink[] {
    const out: Backlink[] = [];
    for (const source of this.notePaths()) {
      const lines = this.read(`${this.root}/${source}`).split("\n");
      for (const link of this.links(source)) {
        if (link.resolved !== rel) continue;
        out.push({
          source,
          heading: link.heading,
          block: link.block,
          alias: link.alias,
          kind: link.kind,
          line: link.line,
          context: (lines[link.line - 1] ?? "").trim(),
        });
      }
    }
    return out;
  }

  /**
   * The tree around a note or a query, as `mind_map` answers, without its limits: the demo vault is
   * small. A query is `tag:#name` or a text to search.
   */
  mindMap(start: MindMapStart, depth: number): MindMap {
    const node = (kind: MindMapNode["kind"], label: string, path: string | null): MindMapNode => ({
      kind,
      label,
      rootPath: path === null ? null : this.root,
      path,
      heading: kind === "heading" ? label : null,
      children: [],
    });
    const seen = new Set<string>();
    const add = (parent: MindMapNode, path: string): MindMapNode[] => {
      if (seen.has(path)) return [];
      seen.add(path);
      const child = node("note", this.title(path), path);
      parent.children.push(child);
      return [child];
    };
    let root: MindMapNode;
    let level: MindMapNode[];
    let levels = 0;
    if ("note" in start) {
      const { path } = start.note;
      if (!this.notePaths().includes(path)) throw `${path}: no such note`;
      root = node("note", this.title(path), path);
      seen.add(path);
      const open: [number, MindMapNode][] = [];
      for (const m of this.read(`${this.root}/${path}`).matchAll(/^(#{1,3})\s+(.+)$/gm)) {
        while (open.length && open.at(-1)![0] >= m[1]!.length) open.pop();
        const heading = node("heading", m[2]!.trim(), path);
        (open.at(-1)?.[1] ?? root).children.push(heading);
        open.push([m[1]!.length, heading]);
      }
      level = [root];
    } else {
      root = node("topic", start.query, null);
      level = this.matching(start.query).flatMap((path) => add(root, path));
      levels = 1;
    }
    for (; levels < depth; levels++) {
      level = level.flatMap((parent) => {
        const outgoing = this.links(parent.path!).flatMap((link) => link.resolved ?? []);
        const incoming = this.backlinks(parent.path!).map((link) => link.source);
        return [...outgoing, ...incoming].flatMap((path) => add(parent, path));
      });
    }
    return { root, truncated: false };
  }

  /** The notes a query names: `tag:#name` or a text to search. */
  matching(query: string): string[] {
    const tag = /^tag:#?(.+)$/.exec(query)?.[1]?.toLowerCase();
    if (!tag) return this.search(query).map((hit) => hit.path);
    return this.notePaths().filter((path) =>
      this.noteTags(path).some((t) => t.toLowerCase() === tag),
    );
  }

  private noteTags(rel: string): string[] {
    const text = this.read(`${this.root}/${rel}`);
    return [...new Set([...text.matchAll(TAG)].map((m) => m[1]!))];
  }

  /** The notes and their wikilinks, as `vault_graph` answers for one root. */
  graph(): Pick<VaultGraph, "nodes" | "edges"> {
    const nodes: GraphNode[] = [];
    const edges: [number, number][] = [];
    const positions = new Map<string, number>();
    const position = (key: string, node: () => Omit<GraphNode, "root">): number => {
      let at = positions.get(key);
      if (at === undefined) {
        at = nodes.push({ root: 0, ...node() }) - 1;
        positions.set(key, at);
      }
      return at;
    };
    const note = (path: string): number =>
      position(path, () => ({
        path,
        title: this.title(path),
        kind: "note",
        tags: this.noteTags(path),
      }));
    const files = this.relativeFiles().filter((p) => !/(^|\/)\./.test(p));
    const seen = new Set<string>();
    for (const path of this.notePaths()) {
      const source = note(path);
      for (const link of this.links(path)) {
        const file = files.find((p) => p === link.target || basename(p) === link.target);
        let target: number;
        if (link.resolved) {
          target = note(link.resolved);
        } else if (file) {
          target = position(file, () => ({
            path: file,
            title: basename(file),
            kind: "attachment",
            tags: [],
          }));
        } else {
          // A key no path can be, so a target never meets a file of the same name.
          target = position(`\0${link.target}`, () => ({
            path: null,
            title: link.target,
            kind: "unresolved",
            tags: [],
          }));
        }
        if (source === target || seen.has(`${source} ${target}`)) continue;
        seen.add(`${source} ${target}`);
        edges.push([source, target]);
      }
    }
    return { nodes, edges };
  }

  /** The tasks `filter` lets through, as `tasks` answers; the default is every open task. */
  tasks(filter: TaskFilter = {}): TaskRow[] {
    const out: TaskRow[] = [];
    const wantedText = filter.text?.toLowerCase() ?? "";
    const wantedTags = (filter.tags ?? []).map((tag) => tag.replace(/^#/, "").toLowerCase());
    const noteTags = new Map(
      this.frontmatters(null).map(([path, data]) => [path, [data["tags"] ?? []].flat()]),
    );
    for (const path of this.notePaths()) {
      if (!path.startsWith(filter.path ?? "")) continue;
      let heading: string | null = null;
      let fenced = false;
      this.read(`${this.root}/${path}`)
        .split("\n")
        .forEach((source, i) => {
          if (source.startsWith("```")) fenced = !fenced;
          if (fenced) return;
          heading = /^#{1,6}\s+(.+)$/.exec(source)?.[1]?.trim() ?? heading;
          const task = /^\s*[-*+] \[([ xX])\]\s+(.*)$/.exec(source);
          if (!task) return;
          const done = task[1] !== " ";
          if (done && !filter.done) return;
          const tags = [...source.matchAll(TAG)]
            .map((m) => m[1]!)
            .concat((noteTags.get(path) ?? []).map(String))
            .map((tag) => tag.replace(/^#/, "").toLowerCase());
          const tagged = wantedTags.every((w) => tags.some((t) => `${t}/`.startsWith(`${w}/`)));
          if (!tagged || !task[2]!.toLowerCase().includes(wantedText)) return;
          const title = this.title(path);
          const text = task[2]!.trim();
          out.push({ path, title, line: i + 1, text, done, heading, source });
        });
    }
    return out.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : a.line - b.line));
  }

  tags(): TagCount[] {
    const counts = new Map<string, number>();
    for (const rel of this.notePaths()) {
      const seen = new Set<string>();
      for (const m of this.read(`${this.root}/${rel}`).matchAll(TAG)) seen.add(m[1]!);
      for (const tag of seen) counts.set(tag, (counts.get(tag) ?? 0) + 1);
    }
    return [...counts]
      .map(([tag, count]) => ({ tag, count }))
      .sort((a, b) => b.count - a.count || a.tag.localeCompare(b.tag));
  }

  baseViews(source: string): BaseView[] {
    const base = (parse(source) ?? {}) as DemoBase;
    return (base.views ?? []).map((v) => ({ name: v.name ?? null, type: v.type ?? "" }));
  }

  /**
   * The table of a table view (default: the first): `file.name` and note properties; nothing is
   * grouped or limited, and only a clicked column sorts. A base with a `type == "…"` filter is
   * filtered and may have a cards view (the Links view).
   */
  baseQuery(source: string, index: number | null, sort: BaseSort | null): BaseResult {
    const base = (parse(source) ?? {}) as DemoBase;
    const type = TYPE_FILTER.exec(String(base.filters))?.[1];
    const wanted = (v: { type?: string }) =>
      v.type === "table" || (type !== undefined && v.type === "cards");
    const view = index === null ? base.views?.find(wanted) : base.views?.[index];
    if (!view || !wanted(view)) throw "The base defines no table view.";
    const ids = (view.order ?? []).filter((id) => !/^(formula\.|file\.(?!name$))/.test(id));
    if (ids.length === 0) ids.push("file.name");
    const key = (id: string) => id.replace(/^note\./, "");
    const result: BaseResult = {
      view: view.name ?? null,
      columns: ids.map((id) => ({
        id,
        label: base.properties?.[id]?.displayName ?? key(id),
        property: id.startsWith("file.") ? null : key(id),
      })),
      rows: this.notePaths().flatMap((path) => {
        const frontmatter = /^---\n([\s\S]*?)\n---\n/.exec(this.read(`${this.root}/${path}`));
        const values = ((frontmatter ? parse(frontmatter[1]!) : null) ?? {}) as Record<
          string,
          unknown
        >;
        if (type !== undefined && values["type"] !== type) return [];
        const image = view.image ? values[key(view.image)] : undefined;
        return [
          {
            path,
            note: true,
            cover:
              typeof image !== "string"
                ? null
                : /^https?:/.test(image)
                  ? { type: "url" as const, value: image }
                  : image.startsWith("#")
                    ? { type: "color" as const, value: image }
                    : null,
            cells: ids.map((id): BaseCell =>
              id === "file.name" ? { type: "text", value: stem(path) } : demoCell(values[key(id)]),
            ),
          },
        ];
      }),
      grouping: null,
      cards:
        view.type === "cards"
          ? {
              image: view.image !== undefined,
              imageFit: "cover",
              imageAspectRatio: view.imageAspectRatio ?? 1,
              cardSize: view.cardSize ?? 200,
            }
          : null,
      unsupported: (["filters", "formulas"] as const).filter(
        (k) => base[k] !== undefined && !(k === "filters" && type !== undefined),
      ),
    };
    const column = sort ? ids.indexOf(sort.property) : -1;
    if (column >= 0) {
      const text = (row: BaseResult["rows"][number]) => cellText(row.cells[column]!);
      const direction = sort?.direction === "DESC" ? -1 : 1;
      result.rows.sort((a, b) => direction * text(a).localeCompare(text(b)));
    }
    return result;
  }

  search(query: string): SearchHit[] {
    const needle = query.trim().toLowerCase();
    if (!needle) return [];
    const hits: SearchHit[] = [];
    for (const rel of this.notePaths()) {
      const snippets = this.read(`${this.root}/${rel}`)
        .split("\n")
        .flatMap((line, i) => {
          const at = line.toLowerCase().indexOf(needle);
          if (at < 0) return [];
          const text = `${line.slice(0, at)}\u0001${line.slice(at, at + needle.length)}\u0002${line.slice(at + needle.length)}`;
          return [{ line: i + 1, text }];
        });
      if (snippets.length) {
        hits.push({
          path: rel,
          title: this.title(rel),
          modified: this.modified,
          matches: snippets.length,
          snippets: snippets.slice(0, 3),
        });
      }
    }
    return hits;
  }
}

const DATE = /^\d{4}-\d{2}-\d{2}([T ]\d{2}:\d{2}.*)?$/;

/** The type of a frontmatter value like the index: text, number, checkbox, date or list. */
function propertyType(value: unknown): PropertyType {
  if (typeof value === "boolean") return "checkbox";
  if (typeof value === "number") return "number";
  if (Array.isArray(value)) return "list";
  if (value instanceof Date || (typeof value === "string" && DATE.test(value.trim())))
    return "date";
  return "text";
}
