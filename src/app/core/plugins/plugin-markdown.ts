import { Injectable, signal } from "@angular/core";

import { relativeTo } from "../git/history.service";

/** The part of the note a block came from, as `MarkdownPostProcessorContext.getSectionInfo` returns it. */
export interface MarkdownSectionInfo {
  text: string;
  /** 0-based first line of the block. */
  lineStart: number;
  /** 0-based last line of the block. */
  lineEnd: number;
}

/** What a processor of a plugin may add to its context: an object with a lifecycle. */
export interface MarkdownChild {
  load(): unknown;
  unload(): unknown;
}

export interface MarkdownPostProcessorContext {
  /** Relative to the vault; absolute only for a note outside it. */
  sourcePath: string;
  /** Ties `child` to the output: it loads now and unloads when the note renders anew or the plugin is disabled. */
  addChild(child: MarkdownChild): void;
  /** Null for an element that is no block of the note, also for one inside an embedded note. */
  getSectionInfo(el: HTMLElement): MarkdownSectionInfo | null;
}

export type MarkdownPostProcessor = (el: HTMLElement, ctx: MarkdownPostProcessorContext) => unknown;
export type MarkdownCodeBlockProcessor = (
  source: string,
  el: HTMLElement,
  ctx: MarkdownPostProcessorContext,
) => unknown;

/** The note being rendered. */
export interface MarkdownSource {
  /** The absolute path of the note; empty for none. */
  path: string;
  vaultRoot: string | null;
  text: string;
}

interface Entry {
  /** The name of the plugin, as its error box shows it. */
  readonly plugin: string;
  /** Null: a post-processor. */
  readonly language: string | null;
  readonly order: number;
  readonly run: (...args: never[]) => unknown;
}

/** What one entry made inside a rendered note. */
interface Output {
  readonly entry: Entry;
  readonly children: MarkdownChild[];
  /** Set once the output is cleared or its plugin is disabled: a child added later unloads at once. */
  released: boolean;
  /** Puts back what the entry replaced. */
  restore(): void;
}

/**
 * The markdown post-processors and code block processors of plugins (docs/plugins.md). The preview
 * calls `process` after it rendered a note; `version` changes when a processor comes or goes, so
 * the preview renders again.
 */
@Injectable({ providedIn: "root" })
export class PluginMarkdown {
  private entries: Entry[] = [];
  private readonly outputs = new Map<HTMLElement, Output[]>();
  /** The render of each root that is current; a chain of an older render stops at its next step. */
  private readonly tokens = new WeakMap<HTMLElement, number>();
  private renders = 0;
  private readonly versionSignal = signal(0);
  /** Changes with every registration and every undo. */
  readonly version = this.versionSignal.asReadonly();

  /** Whether a processor is registered: the preview then gives each render its own element. */
  active(): boolean {
    return this.entries.length > 0;
  }

  /** Registers a post-processor of `plugin`; the result undoes it and removes what it rendered. */
  addPostProcessor(plugin: string, run: MarkdownPostProcessor, order = 0): () => void {
    return this.add({ plugin, language: null, order, run: run as Entry["run"] });
  }

  /** Registers a processor of ```` ```language ```` blocks of `plugin`. */
  addCodeBlockProcessor(
    plugin: string,
    language: string,
    run: MarkdownCodeBlockProcessor,
    order = 0,
  ): () => void {
    return this.add({ plugin, language, order, run: run as Entry["run"] });
  }

  /** Whether a processor of ```` ```language ```` blocks is registered. */
  handles(language: string): boolean {
    return this.entries.some((e) => e.language === language);
  }

  /**
   * Runs the code block processors, then the post-processors, on the rendered `root`. Post-processors
   * get `root` itself and may change it (classes, listeners, late output), so it belongs to this one
   * render: the caller drops it with the render.
   */
  async process(root: HTMLElement, source: MarkdownSource): Promise<void> {
    this.clear(root);
    const token = ++this.renders;
    this.tokens.set(root, token);
    // After an await: this render is still the current one of `root`.
    const current = (): boolean => this.tokens.get(root) === token;
    const entries = [...this.entries].sort((a, b) => a.order - b.order);
    if (entries.length === 0) return;
    const outputs: Output[] = [];
    this.outputs.set(root, outputs);

    // As a plugin names files everywhere else (`MarkdownView.file`).
    const pluginPath = (path: string): string =>
      (source.vaultRoot === null ? null : relativeTo(source.vaultRoot, path)) ?? path;

    const context = (output: Output, target: HTMLElement): MarkdownPostProcessorContext => ({
      // A block of an embedded note belongs to that note.
      sourcePath: pluginPath(embedOf(root, target)?.dataset["sourcePath"] ?? source.path),
      addChild: (child) => {
        if (output.released) {
          // The output is gone (disabled, rendered anew): the child never lives.
          unload([child]);
          return;
        }
        output.children.push(child);
        // A child that fails to load shows its error; the processor keeps running.
        void this.guard(output, target, () => child.load());
      },
      getSectionInfo: (el) => sectionInfo(root, el, source.text),
    });

    for (const code of Array.from(root.querySelectorAll<HTMLElement>("pre > code"))) {
      const language = languageOf(code);
      if (!current()) return;
      const entry = entries.find((e) => e.language === language && this.entries.includes(e));
      const pre = code.parentElement;
      if (!entry || !language || !pre || !root.contains(pre)) continue;
      // A decorated block sits in a wrapper that goes with it.
      const original = pre.closest<HTMLElement>(".code-block") ?? pre;
      const el = document.createElement("div");
      el.className = `plugin-block plugin-block-${language}`;
      const line = pre.dataset["line"] ?? code.dataset["line"];
      if (line !== undefined) el.dataset["line"] = line;
      original.replaceWith(el);
      const output: Output = {
        entry,
        children: [],
        released: false,
        restore: () => {
          el.replaceWith(original);
        },
      };
      outputs.push(output);
      await this.guard(output, el, () =>
        (entry.run as MarkdownCodeBlockProcessor)(code.textContent ?? "", el, context(output, el)),
      );
    }

    for (const entry of entries) {
      if (!current()) return;
      // Disabled while an earlier processor was pending.
      if (entry.language !== null || !this.entries.includes(entry)) continue;
      const output: Output = { entry, children: [], released: false, restore: () => {} };
      outputs.push(output);
      // One failing processor shows its error at the end of the note; the rest still run.
      await this.guard(output, root, () =>
        (entry.run as MarkdownPostProcessor)(root, context(output, root)),
      );
    }
  }

  /**
   * Unloads what the processors rendered in `root` and puts the blocks back; the preview calls it
   * when it renders anew or goes away. A render of `root` that is still running stops.
   */
  clear(root: HTMLElement): void {
    const outputs = this.outputs.get(root);
    this.outputs.delete(root);
    this.tokens.delete(root);
    for (const output of (outputs ?? []).slice().reverse()) {
      output.released = true;
      unload(output.children);
      output.restore();
    }
  }

  private add(entry: Entry): () => void {
    this.entries.push(entry);
    this.versionSignal.update((v) => v + 1);
    return () => {
      this.entries = this.entries.filter((e) => e !== entry);
      for (const outputs of this.outputs.values()) {
        const gone = outputs.filter((o) => o.entry === entry);
        // In place, and kept in the map when empty: a running `process` still adds to this array.
        const kept = outputs.filter((o) => o.entry !== entry);
        outputs.splice(0, outputs.length, ...kept);
        for (const output of gone) {
          output.released = true;
          unload(output.children);
          output.restore();
        }
      }
      this.versionSignal.update((v) => v + 1);
    };
  }

  /** A processor that throws or rejects leaves an error message in its place and breaks nothing else. */
  private async guard(output: Output, el: HTMLElement, run: () => unknown): Promise<void> {
    try {
      await run();
    } catch (err) {
      // Too late: the plugin is disabled, or `el` already shows another render.
      if (output.released) return;
      const block = el.classList.contains("plugin-block");
      const box = errorBox(output.entry.plugin, block, err);
      // A block shows only the error; a post-processor works on the whole note, so it comes last.
      if (block) el.replaceChildren(box);
      else el.append(box);
    }
  }
}

/** What failed and what to do, in the words of the user; the exception text only as details. */
function errorBox(plugin: string, block: boolean, err: unknown): HTMLElement {
  const box = document.createElement("div");
  box.className = "mermaid-error plugin-error";
  box.setAttribute("role", "alert");
  const message = document.createElement("div");
  message.textContent = block
    ? $localize`:@@plugins.markdown.blockFailed:The plugin "${plugin}:name:" could not show this block. Check the content of the block, or disable the plugin in Settings → Vault → Plugins.`
    : $localize`:@@plugins.markdown.noteFailed:The plugin "${plugin}:name:" could not process this note. Reload the note, or disable the plugin in Settings → Vault → Plugins.`;
  const details = document.createElement("details");
  const summary = document.createElement("summary");
  summary.textContent = $localize`:@@plugins.markdown.details:Details`;
  const text = document.createElement("pre");
  text.textContent = err instanceof Error ? err.message : String(err);
  details.append(summary, text);
  box.append(message, details);
  return box;
}

function unload(children: MarkdownChild[]): void {
  for (const child of children.splice(0).reverse()) {
    try {
      void Promise.resolve(child.unload()).catch(() => undefined);
    } catch {
      // Unloading goes on with the rest.
    }
  }
}

function languageOf(code: HTMLElement): string | null {
  const cls = Array.from(code.classList).find((c) => c.startsWith("language-"));
  return cls ? cls.slice("language-".length) : null;
}

/** The body of the embedded note below `root` that holds `el`. */
function embedOf(root: HTMLElement, el: HTMLElement): HTMLElement | null {
  const body = el.closest<HTMLElement>(".embed-body");
  return body && body !== root && root.contains(body) ? body : null;
}

/**
 * The lines of the top-level block that holds `el`, from the `data-line` of the blocks of `root`.
 * The `data-line` of an embedded note counts the lines of that note, so it is left out.
 */
function sectionInfo(root: HTMLElement, el: HTMLElement, text: string): MarkdownSectionInfo | null {
  if (embedOf(root, el)) return null;
  // Only the outermost: a task item inside a list has a line too. Not just the children of `root`:
  // the line of a code block is on its `<code>`.
  const blocks = Array.from(root.querySelectorAll<HTMLElement>("[data-line]")).filter((b) => {
    const outer = b.parentElement?.closest("[data-line]");
    return !embedOf(root, b) && !(outer && outer !== root && root.contains(outer));
  });
  const pre = el.closest("pre");
  const own = blocks.find((b) => b.contains(el) || (pre !== null && b.parentElement === pre));
  if (!own) return null;
  const lineStart = Number(own.dataset["line"]);
  if (!Number.isFinite(lineStart)) return null;
  const lines = text.split("\n");
  const next = blocks
    .map((b) => Number(b.dataset["line"]))
    .filter((n) => Number.isFinite(n) && n > lineStart)
    .sort((a, b) => a - b)[0];
  let lineEnd = next === undefined ? lines.length - 1 : next - 1;
  while (lineEnd > lineStart && lines[lineEnd]?.trim() === "") lineEnd--;
  return { text, lineStart, lineEnd };
}
