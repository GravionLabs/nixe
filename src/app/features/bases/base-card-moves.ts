import { computed, signal } from "@angular/core";
import type { Signal, WritableSignal } from "@angular/core";

import { cellText } from "../../core/bases/cell-text";
import type { BaseGroup, BaseResult, BaseRow } from "../../core/file/backend";
import type { NoteEditService } from "../../core/file/note-edit.service";
import { commandErrorMessage } from "../../core/i18n/command-error";
import { basename, joinPath } from "../../core/markdown/paths";
import { changeProperty, removeProperty } from "../../core/markdown/property-change";
import type { UndoNotice } from "../../core/workspace/vault-undo.service";
import { editKey } from "./base-rows";
import { baseText } from "./base-texts";
import { cellOfValue } from "./cell-edit";

/** A card that was moved and that the shown result may still have in its old column. */
export interface MovedCard {
  /** The column it shows in. */
  target: BaseGroup;
  /** The writes that are under way. */
  pending: number;
  /** The column whose value was written last; null when no result misses it. */
  stored: BaseGroup | null;
  /** The number of that write. */
  storedAt: number;
}

/** A column a card can be moved to. It stays the same column when a newer result is shown. */
export interface MoveTarget {
  /** What tells the column from the others, see `BaseCardMoves.columnKey`. */
  key: string;
  name: string;
  group: BaseGroup;
  /** The property the board was grouped by. */
  property: string;
}

interface Context {
  result: Signal<BaseResult | null>;
  /** False in the reading view. */
  editable: boolean;
  vaultRoot: () => string | null;
  notes: Pick<NoteEditService, "editText">;
  notice: WritableSignal<string | null>;
  /** The message that offers Undo. */
  undoNotice: WritableSignal<UndoNotice | null>;
  /** A kept answer may hold the column from before a move. */
  forget: () => void;
}

/** Undo found another value than the move wrote. */
class ChangedSince extends Error {}

/** What tells a group from the others, also in the next result. */
const groupKey = (group: BaseGroup): string =>
  JSON.stringify([group.value.type, group.value.value]);

const sameValue = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);

const groupName = (group: BaseGroup): string => cellText(group.value) || baseText.noValue();

/** The value the note text holds for `property`; `undefined` when it lacks the key. */
function valueIn(text: string, property: string): unknown {
  let value: unknown;
  changeProperty(text, property, (current) => {
    value = current;
    return undefined;
  });
  return value;
}

/** `result` with the moved cards in their new columns, by `editKey` of note and property. */
export function withMoves(result: BaseResult, moved: ReadonlyMap<string, MovedCard>): BaseResult {
  const grouping = result.grouping;
  const property = grouping?.property;
  if (!moved.size || !result.kanban || !grouping || !property) return result;
  let start = 0;
  const columns = grouping.groups.map((group) => ({
    group,
    rows: result.rows.slice(start, (start += group.rows)),
  }));
  const shows = result.columns.map((c) => c.property?.toLowerCase() === property.toLowerCase());
  for (const row of result.rows) {
    const target = moved.get(editKey(row.path, property))?.target;
    if (!target) continue;
    const from = columns.find((c) => c.rows.includes(row));
    if (!from || groupKey(from.group) === groupKey(target)) continue;
    let to = columns.find((c) => groupKey(c.group) === groupKey(target));
    if (!to) {
      // A newer result has no such column any more: the write under way brings it back.
      to = { group: target, rows: [] };
      const last = columns.at(-1)!;
      columns.splice(last.group.value.value === null ? -1 : columns.length, 0, to);
    }
    from.rows = from.rows.filter((r) => r !== row);
    const value = cellOfValue(target.write);
    const cells = row.cells.map((cell, i) => (shows[i] ? value : cell));
    to.rows.push({ ...row, cells } satisfies BaseRow);
  }
  return {
    ...result,
    rows: columns.flatMap((c) => c.rows),
    grouping: {
      ...grouping,
      groups: columns.map((c) => ({ ...c.group, rows: c.rows.length })),
    },
  };
}

/**
 * The cards moved to another column of the board (#2146), written into their notes. A card shows in
 * its new column while the value is written and until a result read after the write is shown.
 */
export class BaseCardMoves {
  /** By `editKey`. */
  private readonly moved = signal<ReadonlyMap<string, MovedCard>>(new Map());
  /** The result with the moved cards in their new columns. */
  readonly shown = computed(() => {
    const result = this.context.result();
    return result && withMoves(result, this.moved());
  });
  private readonly groups = computed(() => this.shown()?.grouping?.groups ?? []);
  /** The column of each card whose value can be written, by its path. */
  private readonly places = computed<ReadonlyMap<string, number>>(() => {
    const places = new Map<string, number>();
    const result = this.shown();
    const groups = this.groups();
    if (!this.context.editable || !result?.kanban || !result.grouping?.property) return places;
    let start = 0;
    groups.forEach((group, column) => {
      const rows = result.rows.slice(start, (start += group.rows));
      if (group.write === undefined) return;
      // A file that is no note has no properties to write.
      for (const row of rows) if (row.note) places.set(row.path, column);
    });
    return places;
  });
  /** Whether there is another column to move a card to. */
  private readonly choice = computed(
    () => this.groups().filter((group) => group.write !== undefined).length > 1,
  );
  /** Counts the finished writes. */
  private writes = 0;
  /** Counts the shown files: a write for the one before changes nothing here. */
  private epoch = 0;

  constructor(private readonly context: Context) {}

  /** Another file is shown: the moves of the one before do not apply to it. */
  clear(): void {
    this.epoch++;
    this.moved.set(new Map());
  }

  /** Marks the start of a query; `answered` gets it with the result. */
  asked(): number {
    return this.writes;
  }

  /** A result that was asked for at `asked` is shown: it holds what was written before. */
  answered(asked: number): void {
    this.moved.update((moved) => {
      const next = new Map(moved);
      for (const [key, card] of moved) {
        if (!card.stored || card.storedAt > asked) continue;
        if (card.pending) next.set(key, { ...card, stored: null });
        else next.delete(key);
      }
      return next;
    });
  }

  /** Whether the card of `path` can be moved to another column. */
  movable(path: string): boolean {
    return this.choice() && this.places().has(path);
  }

  /**
   * What tells the column at `column` from the others, also in the next result, where its place may
   * be another one; null when no card can be moved to it.
   */
  columnKey(column: number): string | null {
    const group = this.groups()[column];
    return group?.write === undefined ? null : groupKey(group);
  }

  /** The key of the column the card of `path` is in now; null when it cannot be moved. */
  columnOf(path: string): string | null {
    const column = this.places().get(path);
    return column === undefined ? null : this.columnKey(column);
  }

  /** The columns the card of `path` can be moved to; none when it cannot be moved. */
  targets(path: string): MoveTarget[] {
    const from = this.columnOf(path);
    const property = this.shown()?.grouping?.property;
    if (from === null || !property) return [];
    return this.groups().flatMap((group, column) => {
      const key = this.columnKey(column);
      return key === null || key === from ? [] : [{ key, name: groupName(group), group, property }];
    });
  }

  /**
   * Writes the value of the column `to` into the note of the card and offers Undo. When it cannot
   * be written, the card goes back and a message says why. The column may be gone from the board by
   * now: the card brings it back. Resolves when the write has ended.
   */
  async move(path: string, to: MoveTarget): Promise<void> {
    const root = this.context.vaultRoot();
    const property = this.shown()?.grouping?.property;
    const at = this.places().get(path);
    const target = to.group;
    if (!root || at === undefined || this.columnOf(path) === to.key) return;
    // The board is grouped by something else by now: the value is not one of that property.
    if (!property || property !== to.property) return;
    const from = this.groups()[at]!;
    const value = target.write;
    const file = joinPath(root, path);
    const note = basename(path).replace(/\.[^.]*$/, "");
    const epoch = this.epoch;
    const key = editKey(path, property);
    let old: unknown;
    let before = "";
    let after = "";

    const apply = (text: string): string => {
      before = text;
      old = valueIn(text, property);
      after = changeProperty(text, property, () => value).text;
      return after;
    };
    const failed = (reason: string) => baseText.moveFailed(note, reason);
    if (!(await this.write(epoch, key, target, file, apply, failed))) return;

    const takeBack = (text: string): string => {
      // Nothing else changed: the note gets back its exact text, with the notation of the value.
      if (text === after) return before;
      if (!sameValue(valueIn(text, property), value)) throw new ChangedSince();
      if (old === undefined) return removeProperty(text, property);
      return changeProperty(text, property, () => old).text;
    };
    const notUndone = (reason: string) => baseText.undoFailed(note, reason);
    this.context.undoNotice.set({
      text: baseText.moved(note, to.name),
      // The note held the value already: there is nothing to take back.
      undo: before !== after,
      error: false,
      run: () => this.write(epoch, key, from, file, takeBack, notUndone),
    });
  }

  /** Shows the card in `target` while `apply` changes its note; false, with a message, on failure. */
  private async write(
    epoch: number,
    key: string,
    target: BaseGroup,
    file: string,
    apply: (text: string) => string,
    failure: (reason: string) => string,
  ): Promise<boolean> {
    this.update(epoch, key, (card) => ({
      target,
      pending: (card?.pending ?? 0) + 1,
      stored: card?.stored ?? null,
      storedAt: card?.storedAt ?? 0,
    }));
    this.context.forget();
    try {
      await this.context.notes.editText(file, apply);
      const storedAt = ++this.writes;
      this.update(
        epoch,
        key,
        (card) => card && { ...card, pending: card.pending - 1, stored: target, storedAt },
      );
      return true;
    } catch (err) {
      this.update(epoch, key, (card) => {
        if (!card) return null;
        // A later move is still being written: its column stays.
        if (card.pending > 1) return { ...card, pending: card.pending - 1 };
        return card.stored && { ...card, pending: 0, target: card.stored };
      });
      const reason =
        err instanceof ChangedSince ? baseText.changedSince() : commandErrorMessage(err);
      const message = failure(reason);
      console.error(message);
      // The tab may be another one by now: the notice goes to the app.
      this.context.notice.set(message);
      return false;
    } finally {
      this.context.forget();
    }
  }

  private update(
    epoch: number,
    key: string,
    change: (card: MovedCard | null) => MovedCard | null,
  ): void {
    if (epoch !== this.epoch) return;
    this.moved.update((moved) => {
      const next = new Map(moved);
      const card = change(moved.get(key) ?? null);
      if (card) next.set(key, card);
      else next.delete(key);
      return next;
    });
  }
}
