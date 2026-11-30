import { describe, expect, it } from "vitest";

import { editFrontmatter } from "../markdown/frontmatter-edit";
import { placeIssues, withPath, withTarget } from "./script-fields";

describe("the output field", () => {
  const output = { target: "file", path: "a.md", other: 1 };

  it("keeps the path only for a target that writes one, and unknown keys always", () => {
    expect(withTarget(output, "append")).toMatchObject({
      value: { target: "append", path: "a.md", other: 1 },
    });
    expect(withTarget(output, "show")).toEqual({
      kind: "set",
      key: "output",
      value: { target: "show", other: 1 },
    });
    expect(withTarget(undefined, "file")).toMatchObject({ value: { target: "file" } });
  });

  it("removes an empty path", () => {
    expect(withPath(output, "b.md")).toMatchObject({ value: { path: "b.md" } });
    expect(withPath(output, "")).toMatchObject({ value: { target: "file", other: 1 } });
  });

  it("refuses to drop a comment inside the mapping", () => {
    const text = "---\noutput:\n  # where it goes\n  target: show\n---\n";
    expect(() => editFrontmatter(text, withTarget({ target: "show" }, "replace"))).toThrow(
      "comments",
    );
  });
});

describe("validation problems", () => {
  it("go to the field of their key, else above", () => {
    const { at, above } = placeIssues(
      [
        { key: "output.path", reason: "required" },
        { key: "tools[0]", reason: "empty" },
        { key: "body", reason: "empty" },
      ],
      ["output", "tools"],
    );
    expect([...at]).toEqual([
      ["output", ["output.path: required"]],
      ["tools", ["tools[0]: empty"]],
    ]);
    expect(above).toEqual(["body: empty"]);
  });
});
