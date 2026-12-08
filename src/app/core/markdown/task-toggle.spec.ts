import { describe, expect, it } from "vitest";
import { checkTask, setTaskState, taskShape } from "./task-toggle";

describe("setTaskState", () => {
  it("ticks and unticks the task on the line", () => {
    expect(setTaskState("- [ ] a\n- [ ] b\n", 1, true)).toBe("- [ ] a\n- [x] b\n");
    expect(setTaskState("- [x] a\n- [x] b\n", 0, false)).toBe("- [ ] a\n- [x] b\n");
    expect(setTaskState("- [X] a", 0, false)).toBe("- [ ] a");
  });

  it("handles nested lists, ordered lists, other bullets and quotes", () => {
    const text = "- [ ] a\n  - [ ] b\n    * [ ] c\n1. [ ] d\n> - [ ] e\n";
    expect(setTaskState(text, 1, true)).toBe(
      "- [ ] a\n  - [x] b\n    * [ ] c\n1. [ ] d\n> - [ ] e\n",
    );
    expect(setTaskState(text, 2, true)).toContain("    * [x] c");
    expect(setTaskState(text, 3, true)).toContain("1. [x] d");
    expect(setTaskState(text, 4, true)).toContain("> - [x] e");
  });

  it("leaves other markers alone", () => {
    expect(setTaskState("- [/] half\n", 0, true)).toBeNull();
    expect(setTaskState("- [-] dropped\n", 0, false)).toBeNull();
  });

  it("returns null for a line that is no task, is out of range or is already in that state", () => {
    expect(setTaskState("text [ ] here\n- item\n", 0, true)).toBeNull();
    expect(setTaskState("- item\n", 0, true)).toBeNull();
    expect(setTaskState("- [ ] a", 5, true)).toBeNull();
    expect(setTaskState("- [ ] a", -1, true)).toBeNull();
    expect(setTaskState("- [x] a", 0, true)).toBeNull();
    expect(setTaskState("- [X] a", 0, true)).toBeNull();
  });

  it("changes one character and keeps CRLF and the rest of the line", () => {
    expect(setTaskState("- [ ] a [x] b\r\n- [ ] c\r\n", 0, true)).toBe(
      "- [x] a [x] b\r\n- [ ] c\r\n",
    );
  });
});

describe("taskShape", () => {
  it("is the same for ticked and unticked lines and differs for other text", () => {
    expect(taskShape("- [x] a\r")).toBe(taskShape("- [ ] a"));
    expect(taskShape("- [ ] a")).not.toBe(taskShape("- [ ] b"));
  });
});

describe("checkTask", () => {
  const changed = /the task was not found/;

  it("changes only the box of the line and keeps every other byte", () => {
    const text = "\uFEFF- [ ] a  \r\ntext\r\n- [ ] b\n- [ ] c";
    expect(checkTask(text, 0, "- [ ] a  ", true)).toBe(
      "\uFEFF- [x] a  \r\ntext\r\n- [ ] b\n- [ ] c",
    );
    expect(checkTask("- [X] a\r\n", 0, "- [X] a", false)).toBe("- [ ] a\r\n");
  });

  it("takes the listed line when several have the same source", () => {
    expect(checkTask("- [ ] a\n- [ ] a\n", 1, "- [ ] a", true)).toBe("- [ ] a\n- [x] a\n");
  });

  it("finds a moved task again when one line has its source", () => {
    expect(checkTask("new\n- [ ] a\n", 0, "- [ ] a", true)).toBe("new\n- [x] a\n");
    // Away from the listed line, the one line that is the source wins over a done one.
    expect(checkTask("new\n- [x] a\n- [ ] a\n", 0, "- [ ] a", true)).toBe(
      "new\n- [x] a\n- [x] a\n",
    );
  });

  it("throws when the task is gone, was edited or cannot be told apart", () => {
    expect(() => checkTask("other\n", 0, "- [ ] a", true)).toThrow(changed);
    expect(() => checkTask("- [ ] a, edited\n", 0, "- [ ] a", true)).toThrow(changed);
    expect(() => checkTask("x\n- [ ] a\n- [ ] a\n", 0, "- [ ] a", true)).toThrow(changed);
    expect(() => checkTask("x\n- [x] a\n- [x] a\n", 0, "- [ ] a", true)).toThrow(changed);
  });

  it("leaves a task that already has the wanted state", () => {
    expect(checkTask("- [x] a\n", 0, "- [ ] a", true)).toBe("- [x] a\n");
    expect(checkTask("new\n- [x] a\n", 0, "- [ ] a", true)).toBe("new\n- [x] a\n");
  });

  it("does not take another task of the same text for the listed one", () => {
    expect(checkTask("- [x] a\n- [ ] a\n", 0, "- [ ] a", true)).toBe("- [x] a\n- [ ] a\n");
    expect(checkTask("- [ ] a\n- [x] a\n", 0, "- [x] a", false)).toBe("- [ ] a\n- [x] a\n");
  });
});
