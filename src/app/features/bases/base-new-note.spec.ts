import { describe, expect, it } from "vitest";

import { newNotePlan, newNoteText } from "./base-new-note";

describe("newNotePlan", () => {
  it("takes the folder and the properties of and conditions", () => {
    const plan = newNotePlan(
      `filters:
  and:
    - file.inFolder("Books")
    - status == "reading"
    - 'file.hasTag("book")'
views:
  - type: table
`,
      0,
    );
    expect(plan).toEqual({
      folder: "Books",
      properties: { status: "reading", tags: ["book"] },
      partial: false,
    });
  });

  it("adds the filters of the view and reads numbers, booleans and note. names", () => {
    const plan = newNotePlan(
      `filters: file.inFolder("/Tasks/")
views:
  - type: table
    filters:
      and:
        - note.done == false
        - priority == 2
`,
      0,
    );
    expect(plan).toEqual({
      folder: "Tasks",
      properties: { done: false, priority: 2 },
      partial: false,
    });
  });

  it("leaves out or, not, comparisons and functions and says so", () => {
    expect(
      newNotePlan(`filters:\n  or:\n    - status == "a"\n    - status == "b"\n`, null),
    ).toEqual({
      folder: null,
      properties: {},
      partial: true,
    });
    const plan = newNotePlan(
      `filters:
  and:
    - status == "a"
    - 'not(file.hasTag("x"))'
    - rating > 3
    - 'file.name.contains("a")'
`,
      null,
    );
    expect(plan).toEqual({ folder: null, properties: { status: "a" }, partial: true });
  });

  it("marks conflicting values", () => {
    const plan = newNotePlan(`filters:\n  and:\n    - status == "a"\n    - status == "b"\n`, null);
    expect(plan.properties).toEqual({ status: "a" });
    expect(plan.partial).toBe(true);
  });

  it("asks for nothing from invalid or empty YAML", () => {
    expect(newNotePlan("a: [", null)).toEqual({ folder: null, properties: {}, partial: false });
    expect(newNotePlan("", null)).toEqual({ folder: null, properties: {}, partial: false });
  });
});

describe("newNoteText", () => {
  it("writes the frontmatter", () => {
    expect(newNoteText({ status: "reading", tags: ["book"] })).toBe(
      "---\nstatus: reading\ntags:\n  - book\n---\n",
    );
    expect(newNoteText({})).toBe("");
  });
});
