import { describe, expect, it } from "vitest";

import type { Command } from "../commands/command-registry";
import { toolbarButtons, toolbarEntries, toolbarGroups } from "./toolbar-core";

const command = (id: string, icon = "M0 0"): Command => ({
  id,
  group: "File",
  title: id,
  icon,
  run: () => undefined,
});
const commands = [command("a"), command("b"), command("c"), command("plain", "")];

describe("toolbarGroups (#1553)", () => {
  const groups = (ids: string[]) =>
    toolbarGroups(ids, commands).map((b) => `${b.divided ? "|" : ""}${b.command.id}`);

  it("marks the button after a separator", () => {
    expect(groups(["a", "|", "b", "c"])).toEqual(["a", "|b", "c"]);
  });

  it("counts separators in a row once and drops one at the end", () => {
    expect(groups(["a", "|", "|", "b", "|"])).toEqual(["a", "|b"]);
  });

  it("keeps one at the start: it parts the list from the controls before it", () => {
    expect(groups(["|", "a"])).toEqual(["|a"]);
  });

  it("moves a separator past an id without a button to the next button", () => {
    expect(groups(["a", "|", "gone", "plain", "b"])).toEqual(["a", "|b"]);
  });

  it("shows a duplicate once and keeps a separator next to it", () => {
    expect(groups(["a", "|", "a", "b"])).toEqual(["a", "|b"]);
  });
});

describe("toolbarButtons", () => {
  it("leaves out separators", () => {
    expect(toolbarButtons(["a", "|", "b"], commands).map((c) => c.id)).toEqual(["a", "b"]);
  });
});

describe("toolbarEntries (#1553)", () => {
  it("lists the known commands once and every separator, with its stored position", () => {
    expect(
      toolbarEntries(["a", "|", "gone", "|", "a", "b"], commands).map((e) => [
        e.key,
        e.index,
        e.command?.id ?? null,
      ]),
    ).toEqual([
      ["a", 0, "a"],
      ["|1", 1, null],
      ["|2", 3, null],
      ["b", 5, "b"],
    ]);
  });
});
