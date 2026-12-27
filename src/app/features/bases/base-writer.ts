import { signal } from "@angular/core";

import type { BaseSourceService } from "../../core/editor/base-source.service";
import { backend } from "../../core/file/backend";
import { commandErrorMessage } from "../../core/i18n/command-error";
import { editBase } from "./base-edit";
import type { BaseEdit, BaseEditRefusal } from "./base-edit-types";
import { changedOnDisk, notWritten, refusedText } from "./base-write-texts";
import type { Written } from "./base-write-texts";

/**
 * The YAML of the tab's file once it was opened in the editor: also what could not be written,
 * so the view shows what was typed. Null for a base in a note and before the first edit.
 */
export async function typedYaml(
  source: BaseSourceService | null,
  path: string,
): Promise<string | null> {
  if (!source || source.path() !== path) return null;
  await source.checkDisk();
  return source.text();
}

const WRITTEN: Partial<Record<BaseEdit["kind"], Written>> = {
  hideColumn: "order",
  moveColumn: "order",
  addColumn: "column",
  setSort: "sort",
  setFilters: "filter",
};

/** Writes the edits of the view to the `.base` file of the tab. */
export class BaseWriter {
  /** Why the last edit was not written; shown with **Edit base**. */
  readonly columnFailure = signal<string | null>(null);
  /** Counts the edits written to the file, so the view reads it again. */
  readonly written = signal(0);
  /** The text of the tab's file the shown view was read from: a write replaces only this text. */
  read: { path: string; text: string } | null = null;

  /** `source` is null for a base in a note, which is never written. */
  constructor(
    private readonly file: () => string | null,
    private readonly source: BaseSourceService | null,
  ) {}

  /**
   * Writes `edit` to the file of the tab, or into the YAML editor while it holds the text. True
   * when the file (or the editor) holds the change.
   */
  async apply(edit: BaseEdit): Promise<boolean> {
    const path = this.file();
    const source = this.source;
    if (!source || path === null) return false;
    const what = WRITTEN[edit.kind] ?? "view";
    this.columnFailure.set(null);
    const typed = source.path() === path ? source.text() : null;
    if (typed !== null) {
      const result = editBase(typed, edit);
      if ("refused" in result) return this.refused(result.refused, what);
      source.change(result.text);
      // A failed write or a conflict shows in the tab, as for typed YAML.
      await source.flush();
      this.written.update((n) => n + 1);
      return true;
    }
    let read: string;
    try {
      read = this.read?.path === path ? this.read.text : await backend.readTextFile(path);
    } catch (err) {
      this.columnFailure.set(notWritten(commandErrorMessage(err), what));
      return false;
    }
    const result = editBase(read, edit);
    if ("refused" in result) return this.refused(result.refused, what);
    let done = true;
    try {
      await backend.replaceTextFile(path, read, result.text);
      this.read = { path, text: result.text };
    } catch (err) {
      done = false;
      const disk = await backend.readTextFile(path).catch(() => null);
      this.columnFailure.set(
        disk !== null && disk !== read
          ? changedOnDisk(what)
          : notWritten(commandErrorMessage(err), what),
      );
      this.read = null;
    }
    this.written.update((n) => n + 1);
    return done;
  }

  private refused(reason: BaseEditRefusal, what: Written): false {
    this.columnFailure.set(refusedText(reason, what));
    return false;
  }
}
