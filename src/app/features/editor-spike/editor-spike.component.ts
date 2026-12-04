// Development view: its texts stay English and are not marked for translation (docs/frontend/i18n.md).
import { commandErrorMessage } from "../../core/i18n/command-error";
import type { ElementRef, OnDestroy } from "@angular/core";
import { Component, signal, ViewChild } from "@angular/core";
import { defaultKeymap, history, historyKeymap } from "@codemirror/commands";
import { markdown } from "@codemirror/lang-markdown";
import { defaultHighlightStyle, syntaxHighlighting } from "@codemirror/language";
import type { Extension } from "@codemirror/state";
import { Compartment, EditorState } from "@codemirror/state";
import { EditorView, drawSelection, keymap } from "@codemirror/view";
import { invoke } from "@tauri-apps/api/core";
import { open as pickFile } from "@tauri-apps/plugin-dialog";

import type { Rating } from "./decoration-logic";
import { CHECKLIST_ITEMS, checklistMarkdown, clampFontSize } from "./decoration-logic";
import { livePreviewSpike } from "./decorations";

const FONT_KEY = "nixe.editorSpike.fontSize";

function readFont(): number {
  try {
    return clampFontSize(localStorage.getItem(FONT_KEY));
  } catch {
    return clampFontSize(null);
  }
}

function themeFor(size: number) {
  return EditorView.theme({
    "&": { fontSize: `${size}px` },
    ".cm-content": { fontSize: `${size}px`, caretColor: "currentColor" },
    ".cm-cursor, .cm-dropCursor": { borderLeft: "2px solid #ff3b30" },
    ".cm-selectionBackground, &.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground":
      {
        background: "rgba(10, 132, 255, 0.35)",
      },
  });
}

/** The extension list of the spike editor; the compartment lets the font size change live. */
export function editorExtensions(theme: Compartment, size: number): Extension[] {
  return [
    history(),
    keymap.of([...defaultKeymap, ...historyKeymap]),
    markdown(),
    syntaxHighlighting(defaultHighlightStyle, { fallback: true }),
    drawSelection(),
    theme.of(themeFor(size)),
    EditorView.lineWrapping,
    livePreviewSpike,
  ];
}

/** Temporary prototype for #59 (CodeMirror 6 on iOS). Dev builds only; remove after the spike. */
@Component({
  selector: "app-editor-spike",
  templateUrl: "./editor-spike.component.html",
  styles: `
    .spike {
      padding: 0.5rem 1rem;
      font-size: 0.85rem;
    }
    .row,
    .item {
      display: flex;
      flex-wrap: wrap;
      gap: 0.25rem;
      align-items: center;
      margin: 0.25rem 0;
    }
    .item span {
      min-width: 12rem;
    }
    select,
    input,
    button {
      font-size: 16px;
    }
    .on {
      font-weight: bold;
      text-decoration: underline;
    }
    .host {
      height: 50vh;
      border: 1px solid gray;
      overflow: hidden;
    }
    .host ::ng-deep .cm-editor {
      height: 100%;
    }
    .host ::ng-deep .cm-scroller {
      overflow: auto;
    }
  `,
})
export class EditorSpikeComponent implements OnDestroy {
  protected readonly items = CHECKLIST_ITEMS;
  protected readonly ratingsList: Rating[] = ["ok", "annoying", "blocker"];
  protected readonly names = signal<string[]>([]);
  protected readonly current = signal("");
  protected readonly status = signal("");
  protected readonly ratings = signal<Record<string, Rating | undefined>>({});
  protected readonly fontSize = signal(readFont());
  private readonly theme = new Compartment();
  private notes: Record<string, string> = {};
  private view: EditorView | undefined;
  @ViewChild("host", { static: true }) private host!: ElementRef<HTMLElement>;

  constructor() {
    void this.refresh();
  }

  ngOnDestroy(): void {
    this.view?.destroy();
  }

  protected async refresh(): Promise<void> {
    try {
      this.names.set(await invoke<string[]>("notes_list"));
    } catch (error) {
      this.status.set(`list FAILED ${commandErrorMessage(error)}`);
    }
  }

  protected async open(name: string): Promise<void> {
    if (!name) return;
    try {
      const start = performance.now();
      const text = await invoke<string>("notes_read", { name });
      this.view?.destroy();
      this.view = new EditorView({
        parent: this.host.nativeElement,
        state: EditorState.create({
          doc: text,
          extensions: editorExtensions(this.theme, this.fontSize()),
        }),
      });
      this.current.set(name);
      this.status.set(
        `opened ${name} (${text.split("\n").length} lines) in ${Math.round(performance.now() - start)} ms`,
      );
    } catch (error) {
      this.status.set(`open FAILED ${commandErrorMessage(error)}`);
    }
  }

  protected async save(): Promise<void> {
    if (!this.view) return;
    try {
      await invoke("notes_write", {
        name: this.current(),
        content: this.view.state.doc.toString(),
      });
      this.status.set(`saved ${this.current()}`);
    } catch (error) {
      this.status.set(`save FAILED ${commandErrorMessage(error)}`);
    }
  }

  protected resize(delta: number): void {
    const size = clampFontSize(this.fontSize() + delta);
    this.fontSize.set(size);
    try {
      localStorage.setItem(FONT_KEY, String(size));
    } catch {
      // Storage can be unavailable; the size then resets on the next launch.
    }
    this.view?.dispatch({ effects: this.theme.reconfigure(themeFor(size)) });
  }

  /** Spike #59: can a file outside the sandbox (iCloud Drive etc.) be read and written back? */
  protected async openExternal(): Promise<void> {
    const lines: string[] = [];
    const report = (): void => this.status.set(lines.join("\n"));
    try {
      const picked = await pickFile({
        multiple: false,
        fileAccessMode: "scoped",
      });
      if (!picked) {
        this.status.set("external: cancelled");
        return;
      }
      lines.push(`external picked: ${picked}`);
      try {
        lines.push(
          `decoded path: ${await invoke<string>("spike_external_path", { path: picked })}`,
        );
      } catch (error) {
        lines.push(`decode FAILED: ${commandErrorMessage(error)}`);
      }
      let content = "";
      try {
        content = await invoke<string>("spike_external_read", { path: picked });
        lines.push(`read OK, ${content.length} chars`);
      } catch (error) {
        lines.push(`read FAILED: ${commandErrorMessage(error)}`);
        report();
        return;
      }
      try {
        await invoke("spike_external_write", { path: picked, content });
        lines.push("write OK (same content written back)");
      } catch (error) {
        lines.push(`write FAILED: ${commandErrorMessage(error)}`);
      }
    } catch (error) {
      lines.push(`pick FAILED: ${commandErrorMessage(error)}`);
    }
    report();
  }

  protected rate(item: string, rating: Rating): void {
    this.ratings.update((r) => ({ ...r, [item]: rating }));
  }

  protected note(item: string, text: string): void {
    this.notes[item] = text;
  }

  protected async copy(): Promise<void> {
    const md = checklistMarkdown(this.ratings(), this.notes);
    try {
      await navigator.clipboard.writeText(md);
      this.status.set("checklist copied");
    } catch (error) {
      this.status.set(`copy FAILED ${commandErrorMessage(error)}\n${md}`);
    }
  }
}
