import "@angular/compiler";
import { signal } from "@angular/core";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { BaseCell, BaseGroup, BaseResult } from "../../core/file/backend";
import type { UndoNotice } from "../../core/workspace/vault-undo.service";
import { BaseCardMoves } from "./base-card-moves";

const cell = (type: string | null, value: unknown): BaseCell => ({ type, value }) as BaseCell;
const text = (value: string) => cell("text", value);
const group = (value: BaseCell, rows: number, write: unknown = value.value): BaseGroup =>
  write === undefined ? { value, rows } : { value, rows, write };

/** A board grouped by `status`; each column is a group and the notes in it. */
function board(...columns: [Omit<BaseGroup, "rows">, string[]][]): BaseResult {
  return {
    view: "Board",
    columns: [{ id: "status", label: "Status", property: "status" }],
    rows: columns.flatMap(([g, paths]) =>
      paths.map((path) => ({
        path,
        note: path.endsWith(".md"),
        cover: null,
        cells: [g.value],
      })),
    ),
    grouping: {
      label: "Status",
      property: "status",
      groups: columns.map(([g, paths]) => ({ ...g, rows: paths.length })),
    },
    cards: null,
    kanban: { image: false, imageFit: "cover", imageAspectRatio: 1, columnWidth: 260 },
    unsupported: [],
  };
}

const PLANNED = group(text("Planned"), 0);
const DOING = group(text("Doing"), 0);
const DONE = group(text("Done"), 0);
const NONE = group(cell(null, null), 0, null);
const NOTE = "---\n# mine\nstatus: Planned # c\nowner: Ada\n---\nBody\n";

/** `NoteEditService` over notes in memory; `hold` keeps the writes waiting until `release`. */
function fakeNotes(files: Record<string, string>) {
  let queue: Promise<unknown> = Promise.resolve();
  const waiting: (() => void)[] = [];
  const notes = {
    files,
    hold: false,
    /** The reasons the next writes fail with; null lets one pass. */
    failures: [] as (string | null)[],
    release: () => waiting.shift()?.(),
    editText: (path: string, apply: (text: string) => string): Promise<void> => {
      const held = notes.hold ? new Promise<void>((resolve) => waiting.push(resolve)) : null;
      const run = queue.then(async () => {
        await held;
        const next = apply(files[path]!);
        const failure = notes.failures.shift();
        if (failure) throw new Error(failure);
        files[path] = next;
      });
      queue = run.catch(() => undefined);
      return run;
    },
  };
  return notes;
}

function setup(first: BaseResult, { note = NOTE, editable = true } = {}) {
  const result = signal<BaseResult | null>(first);
  const notes = fakeNotes({ "/v/p/a.md": note });
  const notice = signal<string | null>(null);
  const undoNotice = signal<UndoNotice | null>(null);
  const moves = new BaseCardMoves({
    result,
    editable,
    vaultRoot: () => "/v",
    notes,
    notice,
    undoNotice,
    forget: () => undefined,
  });
  /** The notes of each column. */
  const columns = () => {
    const shown = moves.shown()!;
    let at = 0;
    return Object.fromEntries(
      shown.grouping!.groups.map((g) => [
        String(g.value.value),
        shown.rows.slice(at, (at += g.rows)).map((r) => r.path),
      ]),
    );
  };
  const target = (path: string, column: number) =>
    moves.targets(path).find(({ key }) => key === moves.columnKey(column));
  /** Chooses the column at `column` for the card, when it is offered. */
  const move = async (path: string, column: number) => {
    const to = target(path, column);
    if (to) await moves.move(path, to);
  };
  return {
    target,
    move,
    result,
    notes,
    notice,
    undoNotice,
    moves,
    columns,
    text: () => notes.files["/v/p/a.md"],
    undo: () => undoNotice()!.run!() as Promise<unknown>,
  };
}

const three = () => board([PLANNED, ["p/a.md", "b.md"]], [DOING, []], [DONE, ["c.md"]]);

beforeEach(() => void vi.spyOn(console, "error").mockImplementation(() => undefined));

describe("BaseCardMoves", () => {
  it("writes the value of the column into the line of the property and shows the card there", async () => {
    const view = setup(three());

    const done = view.move("p/a.md", 2);
    expect(view.columns()).toEqual({ Planned: ["b.md"], Doing: [], Done: ["c.md", "p/a.md"] });
    expect(view.moves.shown()!.rows.at(-1)!.cells).toEqual([text("Done")]);
    await done;

    expect(view.text()).toBe(NOTE.replace("Planned", "Done"));
    expect(view.undoNotice()).toMatchObject({ text: "a moved to Done", undo: true });
  });

  it.each([
    ["a number", cell("number", 3), 3, "status: 3 # c"],
    ["a text of digits", text("3"), "3", 'status: "3" # c'],
    ["a checkbox", cell("checkbox", false), false, "status: false # c"],
    [
      "a date with its time, as the notes write it",
      cell("date", "2024-05-01 10:30"),
      "2024-05-01T10:30:00",
      "status: 2024-05-01T10:30:00 # c",
    ],
    ["a list", cell("list", ["x", 2]), ["x", 2], "status:\n  - x\n  - 2 # c"],
    ["no value", cell(null, null), null, "status: # c"],
  ])("writes %s with its type", async (_name, value, write, line) => {
    const view = setup(board([PLANNED, ["p/a.md"]], [group(value, 0, write), []]));
    await view.move("p/a.md", 1);
    expect(view.text()).toBe(NOTE.replace("status: Planned # c", line));
  });

  it("puts the card back and names the note and the reason when the write fails", async () => {
    const view = setup(three());
    view.notes.failures = ["the note changed on disk"];
    await view.move("p/a.md", 1);

    expect(view.columns()["Planned"]).toEqual(["p/a.md", "b.md"]);
    expect(view.notice()).toBe("a was not moved: the note changed on disk");
    expect(view.undoNotice()).toBeNull();
    expect(view.text()).toBe(NOTE);
  });

  it("ends two quick moves in the last column", async () => {
    const view = setup(three());
    view.notes.hold = true;
    const first = view.move("p/a.md", 1);
    const second = view.move("p/a.md", 2);
    view.notes.release();
    await first;
    expect(view.columns()["Done"]).toEqual(["c.md", "p/a.md"]);
    view.notes.release();
    await second;

    expect(view.columns()["Done"]).toEqual(["c.md", "p/a.md"]);
    expect(view.text()).toContain("status: Done");
  });

  it.each([
    ["the first", ["no", null], "Done", "Done"],
    ["the second", [null, "no"], "Doing", "Doing"],
    ["both", ["no", "no"], "Planned", "Planned"],
  ])(
    "shows what the note holds when %s of two moves fails",
    async (_n, failures, column, value) => {
      const view = setup(three());
      view.notes.failures = failures;
      await Promise.all([view.move("p/a.md", 1), view.move("p/a.md", 2)]);

      expect(view.columns()[column]).toContain("p/a.md");
      expect(view.text()).toContain(`status: ${value}`);
    },
  );

  it("keeps the card in place when an answer comes during the write, also without its column", async () => {
    const view = setup(three());
    view.notes.hold = true;
    const done = view.move("p/a.md", 1);
    // Read before the write: the empty column is gone from it.
    const asked = view.moves.asked();
    view.result.set(board([PLANNED, ["p/a.md", "b.md"]], [DONE, ["c.md"]], [NONE, ["d.md"]]));
    view.moves.answered(asked);
    expect(view.columns()).toEqual({
      Planned: ["b.md"],
      Done: ["c.md"],
      Doing: ["p/a.md"],
      null: ["d.md"],
    });
    view.notes.release();
    await done;

    // The answer to a query from before the write does not put it back either.
    view.moves.answered(asked);
    expect(view.columns()["Doing"]).toEqual(["p/a.md"]);
    // One from after it counts, here with a change made elsewhere.
    view.moves.answered(view.moves.asked());
    expect(view.columns()["Planned"]).toEqual(["p/a.md", "b.md"]);
  });

  it("lets a note leave the board and keeps the offer to undo", async () => {
    const view = setup(three());
    await view.move("p/a.md", 2);
    view.result.set(board([PLANNED, ["b.md"]], [DONE, ["c.md"]]));
    view.moves.answered(view.moves.asked());

    expect(view.columns()).toEqual({ Planned: ["b.md"], Done: ["c.md"] });
    await view.undo();
    expect(view.text()).toBe(NOTE);
  });

  it("undoes a move byte for byte and shows the card in its old column", async () => {
    const quoted = NOTE.replace("Planned", '"Planned"');
    const view = setup(three(), { note: quoted });
    await view.move("p/a.md", 1);
    await view.undo();

    expect(view.text()).toBe(quoted);
    expect(view.columns()["Planned"]).toContain("p/a.md");
  });

  it("undoes only the property when the text was changed since", async () => {
    const view = setup(three());
    await view.move("p/a.md", 1);
    view.notes.files["/v/p/a.md"] += "More\n";
    await view.undo();
    expect(view.text()).toBe(`${NOTE}More\n`);
  });

  it("removes the key on undo when the note had none", async () => {
    const note = "---\nowner: Ada\n---\n";
    const view = setup(board([PLANNED, []], [NONE, ["p/a.md"]]), { note });
    await view.move("p/a.md", 0);
    expect(view.text()).toBe("---\nowner: Ada\nstatus: Planned\n---\n");
    view.notes.files["/v/p/a.md"] += "More\n";
    await view.undo();
    expect(view.text()).toBe(`${note}More\n`);
  });

  it("undoes nothing when the property was changed again, and says so", async () => {
    const view = setup(three());
    await view.move("p/a.md", 1);
    const changed = NOTE.replace("Planned", "Blocked");
    view.notes.files["/v/p/a.md"] = changed;
    await view.undo();

    expect(view.text()).toBe(changed);
    expect(view.notice()).toBe(
      "The move of a was not undone: the property was changed again in between.",
    );
    expect(view.columns()["Doing"]).toContain("p/a.md");
  });

  it("offers no undo when the note held the value already", async () => {
    const view = setup(three(), { note: NOTE.replace("Planned", "Done") });
    await view.move("p/a.md", 2);
    expect(view.undoNotice()).toMatchObject({ undo: false });
  });

  it("forgets the moves of a file that is no longer shown", async () => {
    const view = setup(three());
    view.notes.hold = true;
    const done = view.move("p/a.md", 1);
    view.moves.clear();
    view.notes.release();
    await done;
    expect(view.columns()["Planned"]).toEqual(["p/a.md", "b.md"]);
    expect(view.text()).toContain("status: Doing");
  });

  it.each([
    ["at another place", board([DOING, ["p/a.md"]], [DONE, ["c.md"]], [NONE, ["d.md"]])],
    ["gone", board([DOING, ["p/a.md"]], [NONE, ["d.md"]])],
    ["gone, with no other one left", board([DOING, ["p/a.md"]])],
  ])("moves to the chosen column when a newer result has it %s", async (_name, newer) => {
    const view = setup(
      board([PLANNED, ["b.md"]], [DOING, ["p/a.md"]], [DONE, ["c.md"]], [NONE, ["d.md"]]),
    );
    const done = view.target("p/a.md", 2)!;
    view.result.set(newer);
    await view.moves.move("p/a.md", done);

    expect(view.text()).toBe(NOTE.replace("Planned", "Done"));
    expect(view.columns()["Done"]).toContain("p/a.md");
    expect(view.undoNotice()).toMatchObject({ text: "a moved to Done" });
  });

  it("writes nothing when the card is in the chosen column by now", async () => {
    const view = setup(three());
    const done = view.target("p/a.md", 2)!;
    view.result.set(board([PLANNED, ["b.md"]], [DONE, ["c.md", "p/a.md"]]));
    await view.moves.move("p/a.md", done);
    expect(view.text()).toBe(NOTE);
    expect(view.undoNotice()).toBeNull();
  });

  it("writes nothing when the board is grouped by another property by now", async () => {
    const view = setup(three());
    const done = view.target("p/a.md", 2)!;
    const other = three();
    other.grouping!.property = "stage";
    view.result.set(other);
    await view.moves.move("p/a.md", done);
    expect(view.text()).toBe(NOTE);
  });

  it("offers the other columns that have a value to write", () => {
    const mapping = { value: text("a: 1") };
    const view = setup(
      board([PLANNED, ["p/a.md", "pic.png"]], [mapping, ["m.md"]], [DONE, []], [NONE, []]),
    );
    expect(view.moves.targets("p/a.md").map(({ name }) => name)).toEqual(["Done", "No value"]);
    expect([0, 1, 2, 3].map((c) => view.moves.columnKey(c) !== null)).toEqual([
      true,
      false,
      true,
      true,
    ]);
    // A file that is no note, and a card in a column of mappings.
    expect(view.moves.movable("pic.png")).toBe(false);
    expect(view.moves.movable("m.md")).toBe(false);
  });

  it("offers no move on a board with one column", () => {
    const view = setup(board([PLANNED, ["p/a.md"]]));
    expect(view.moves.movable("p/a.md")).toBe(false);
  });

  it("moves no card in the reading view or on a board grouped by a formula", async () => {
    const formula = three();
    formula.grouping!.property = null;
    const target = setup(three()).target("p/a.md", 1)!;
    for (const view of [setup(three(), { editable: false }), setup(formula)]) {
      expect(view.moves.movable("p/a.md")).toBe(false);
      expect(view.moves.targets("p/a.md")).toEqual([]);
      await view.moves.move("p/a.md", target);
      expect(view.text()).toBe(NOTE);
    }
  });
});
