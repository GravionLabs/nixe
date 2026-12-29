// The highlights of the demo vault (#822): in memory, with the rules of `highlights.rs` the reader UIs
// rely on (an anchor per kind, a quote, ids of the same shape, the link found again by its URL).
import type { Highlight, NewHighlight } from "../../app/core/file/backend";
import type { Answers } from "../kit/backend";

const ID = /^\d{8}T\d{6}Z-[0-9a-f]{6}$/;

function anchored(h: Pick<Highlight, "kind" | "cfi" | "url" | "page">): boolean {
  const set = (v: string | null) => v !== null && v.trim() !== "";
  if (h.kind === "epub") return set(h.cfi);
  if (h.kind === "link") return set(h.url);
  return h.kind === "pdf" && h.page !== null && h.page >= 1;
}

const trimLines = (text: string) => text.replace(/\r\n/g, "\n").replace(/^\n+|\n+$/g, "");

export class DemoHighlights {
  private readonly stored = new Map<string, Highlight>();
  private next = 0;

  /** `now` is the fixed time of the demo, so the ids are the same in every run. */
  constructor(private readonly now: number) {}

  add(input: NewHighlight): Highlight {
    if (!input.root.trim() || !input.path.trim()) throw "no source";
    const quote = trimLines(input.quote);
    if (!quote.trim()) throw "no quote";
    const kind = input.kind;
    const h: Highlight = {
      id: "",
      kind,
      root: input.root,
      path: input.path,
      created: new Date(this.now).toISOString().replace(/\.\d{3}Z$/, "+00:00"),
      cfi: kind === "epub" ? (input.cfi ?? null) : null,
      url: kind === "link" ? (input.url ?? null) : null,
      page: kind === "pdf" ? (input.page ?? null) : null,
      prefix: kind === "epub" ? null : (input.prefix ?? null),
      suffix: kind === "epub" ? null : (input.suffix ?? null),
      quote,
      comment: trimLines(input.comment ?? ""),
    };
    if (!anchored(h)) throw `no anchor for a highlight of kind ${kind}`;
    const stamp = new Date(this.now).toISOString().replace(/[-:]|\.\d{3}/g, "");
    h.id = `${stamp}-${(this.next++).toString(16).padStart(6, "0")}`;
    this.stored.set(h.id, h);
    return { ...h };
  }

  list(root: string, path: string, url: string | null): Highlight[] {
    return [...this.stored.values()]
      .filter(
        (h) =>
          (h.root === root && h.path === path) ||
          (url !== null && url.trim() !== "" && h.kind === "link" && h.url === url),
      )
      .sort((a, b) => a.id.localeCompare(b.id))
      .map((h) => ({ ...h }));
  }

  get(id: string): Highlight | null {
    if (!ID.test(id)) throw `not a highlight id: ${id}`;
    const h = this.stored.get(id);
    return h ? { ...h } : null;
  }

  setComment(id: string, comment: string): Highlight {
    const h = this.get(id);
    if (!h) throw `no highlight ${id}`;
    h.comment = trimLines(comment);
    this.stored.set(id, h);
    return { ...h };
  }

  remove(id: string): void {
    if (!this.get(id)) throw `no highlight ${id}`;
    this.stored.delete(id);
  }
}

/** The highlight commands of the demo backend. */
export function demoHighlightAnswers(highlights: DemoHighlights): Answers {
  const text = (value: unknown): string => (typeof value === "string" ? value : "");
  return {
    highlight_add: (a) => highlights.add(a?.["highlight"] as NewHighlight),
    highlight_list: (a) => {
      const url = a?.["url"];
      return highlights.list(
        text(a?.["root"]),
        text(a?.["path"]),
        typeof url === "string" ? url : null,
      );
    },
    highlight_get: (a) => highlights.get(text(a?.["id"])),
    highlight_set_comment: (a) => highlights.setComment(text(a?.["id"]), text(a?.["comment"])),
    highlight_remove: (a) => highlights.remove(text(a?.["id"])),
  };
}
