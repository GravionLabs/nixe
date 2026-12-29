import { Injectable } from "@angular/core";
import { convertFileSrc } from "@tauri-apps/api/core";
import type { MarkdownIt } from "markdown-it";

import { withMark } from "./app-attributes";
import { expandEmbeds } from "./embed-expander";
import { backend } from "../file/backend";
import { classifyHref, resolveVaultLink } from "./link-resolver";
import { createMarkdownRenderer } from "./markdown-renderer";
import { renderNote, type RenderedNote } from "./note";
import { dirname, isAbsolutePath, isUncPath, joinPath } from "./paths";
import { createSanitizer } from "./sanitize";
import { vaultRelative } from "../terminal/note-reference";

export interface RenderContext {
  filePath: string | null;
  wikiRoot: string | null;
  math: boolean;
  /** Vault-relative files; enables `unresolved` marking of wikilinks. */
  vaultFiles?: readonly string[] | null;
  /** Absolute vault root; resolves embedded images and notes. */
  vaultRoot?: string | null;
  /** ```base fences and `.base` embeds become base blocks (reading view, export, preview). */
  bases?: boolean;
}

export { SANITIZE } from "./sanitize";

/** Markdown → sanitized HTML, with local image paths mapped to Tauri's asset protocol. */
@Injectable({ providedIn: "root" })
export class MarkdownService {
  private readonly renderers = new Map<string, MarkdownIt>();
  /** Context of the render in progress, read by the sanitizer hook. */
  private current: RenderContext | null = null;
  private readonly sanitize = createSanitizer((node) => {
    if (node.tagName === "IMG") {
      const url = this.imageUrl(node.getAttribute("src"));
      if (url) node.setAttribute("src", url);
    }
  });

  render(text: string, ctx: RenderContext): string {
    return this.renderNote(text, ctx).html;
  }

  /** Sanitized HTML plus the note's properties and collected tags. */
  renderNote(text: string, ctx: RenderContext): RenderedNote {
    const options = { math: ctx.math, bases: ctx.bases ?? false };
    const key = `${options.math} ${options.bases}`;
    let md = this.renderers.get(key);
    if (!md) {
      md = createMarkdownRenderer(options);
      this.renderers.set(key, md);
    }
    this.current = ctx;
    try {
      return withMark((prefix) => {
        const note = renderNote(
          md,
          text,
          ctx.vaultFiles ?? undefined,
          ctx.vaultRoot ?? undefined,
          vaultRelative(ctx.vaultRoot ?? null, ctx.filePath) ?? undefined,
        );
        return {
          ...note,
          html: this.sanitize(note.html, prefix),
          body: this.sanitize(note.body, prefix),
        };
      });
    } finally {
      this.current = null;
    }
  }

  /**
   * HTML written by hand outside a note (`html()` of a base), cleaned as that of the note
   * `ctx.filePath`: the same profile, and images that load from the same place.
   */
  sanitizeHtml(html: string, ctx: Omit<RenderContext, "math" | "bases">): string {
    this.current = { ...ctx, math: false };
    try {
      // Without the mark of a render every `data-*` attribute goes.
      return this.sanitize(html, "");
    } finally {
      this.current = null;
    }
  }

  /**
   * Fills the `![[Note]]` placeholders below `root`: each note is read through the read command,
   * rendered with the same pipeline (sanitized) and inserted. Cycles and depth > 3 get a placeholder.
   */
  async expandEmbeds(root: HTMLElement, ctx: RenderContext): Promise<void> {
    const { vaultRoot, vaultFiles } = ctx;
    if (!vaultRoot || !vaultFiles || !root.querySelector(".embed[data-embed]")) return;
    const current = vaultRelative(vaultRoot, ctx.filePath) ?? "";
    await expandEmbeds(
      root,
      {
        vaultRoot,
        vaultFiles,
        read: (path) => backend.readTextFile(path),
        render: (text, path) => this.render(text, { ...ctx, filePath: path }),
      },
      [current],
    );
  }

  /**
   * Relative image paths resolve against the document's folder; paths starting
   * with "/" resolve against the wiki/repository root (as on GitHub and Azure
   * DevOps, e.g. "/.attachments/image.png"). A path that names no file of the
   * vault there resolves vault-wide, as in the index of the core.
   */
  private imageUrl(src: string | null): string | null {
    const target = classifyHref(src);
    if (target.kind !== "local" || !this.current) return null;

    let path: string;
    try {
      path = decodeURIComponent(target.path);
    } catch {
      path = target.path;
    }
    // A note names no server to load from.
    if (isUncPath(path)) return null;

    const { filePath, wikiRoot, vaultRoot, vaultFiles } = this.current;
    const rooted = path.startsWith("/") && !!wikiRoot && !path.startsWith(wikiRoot);
    let file: string | null = null;
    if (rooted) file = joinPath(wikiRoot, path);
    else if (isAbsolutePath(path)) file = path;
    else if (filePath) file = joinPath(dirname(filePath), path);

    // A file below the wiki root wins over the search of the vault, as in a click.
    const listed = rooted && vaultFiles?.includes(vaultRelative(vaultRoot ?? null, file) ?? "");
    const found =
      listed || target.fileUrl
        ? null
        : resolveVaultLink(target.path, filePath, {
            root: vaultRoot ?? null,
            files: vaultFiles ?? null,
          });
    const shown = found ?? file;
    return shown === null ? null : convertFileSrc(shown);
  }
}
