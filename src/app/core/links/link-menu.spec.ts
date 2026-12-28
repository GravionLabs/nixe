import type { HxMenuItem } from "@gravionlabs/helix-ui";
import { describe, expect, it, vi } from "vitest";

import type { LinkActionsService } from "./link-actions.service";
import type { CollectionRow, LinkItem } from "./link-list";
import { linkMenu, moveAllMenu, moveChoices, moveMenu } from "./link-menu";

const row = (path: string, hasChildren = false): CollectionRow => ({
  path,
  name: path.split("/").pop()!,
  depth: path.split("/").length - 1,
  count: 0,
  hasChildren,
  color: null,
});

const link = (collection: string) =>
  ({
    path: "Links/Old.md",
    title: "Old",
    collection,
    pinned: false,
    status: "unread",
    url: "u",
  }) as LinkItem;

describe("link menu", () => {
  const actions = {
    move: vi.fn(),
    delete: vi.fn(),
    open: vi.fn(),
  } as unknown as LinkActionsService;
  const collections = [row("Dev", true), row("Dev/Rust"), row("Food")];

  it("lists the links folder and the collections nested as in the navigation", () => {
    const items = moveMenu(link(""), actions, "Links", collections);
    expect(items.map((i) => i.label)).toEqual(["✓ Links", "Dev", "Food", "New collection…"]);
    const dev = items[1]!;
    expect(dev.items!.map((i: HxMenuItem) => i.label)).toEqual(["Dev", "Rust"]);
  });

  it("marks the current collection and turns it off", () => {
    const items = moveMenu(link("Dev/Rust"), actions, "Links", collections);
    expect(items[0]).toMatchObject({ label: "Links", disabled: false });
    expect(items[1]!.items![1]).toMatchObject({ label: "✓ Rust", disabled: true });
  });

  it("moves into the folder of the collection", () => {
    const items = moveMenu(link(""), actions, "Links", collections);
    items[1]!.items![1]!.command!({} as never);
    expect(actions.move).toHaveBeenCalledWith(expect.anything(), "Links/Dev/Rust");
    items[0]!.command!({} as never);
    expect(actions.move).toHaveBeenCalledWith(expect.anything(), "Links");
  });

  it("moves several links with the places of the submenu of one link", () => {
    const move = vi.fn();
    const items = moveAllMenu([link("Food"), link("")], move, "Links", collections);
    expect(items.map((i) => i.label)).toEqual(["Links", "Dev", "Food"]);
    items[1]!.items![1]!.command!({} as never);
    expect(move).toHaveBeenCalledWith("Links/Dev/Rust");
    // The collection all of them are in is off.
    const same = moveAllMenu([link("Food"), link("Food")], move, "Links", collections);
    expect(same[2]).toMatchObject({ label: "✓ Food", disabled: true });
  });

  it("ends with New collection…, which opens the dialog of the link in that mode", () => {
    const items = moveMenu(link(""), actions, "Links", collections);
    items.at(-1)!.command!({} as never);
    expect(actions.open).toHaveBeenCalledWith("move", "Links/Old.md", true);
  });

  it("ends the palette choices with New collection…", () => {
    const choices = moveChoices(link(""), actions, "Links", collections);
    expect(choices.at(-1)!.label).toBe("New collection…");
    choices.at(-1)!.run();
    expect(actions.open).toHaveBeenCalledWith("move", "Links/Old.md", true);
  });

  it("holds the submenu in the menu of a link and deletes at once", () => {
    const menu = linkMenu(link(""), actions, vi.fn(), "Links", collections);
    const move = menu.find((i) => i.label === "Move to collection")!;
    expect(move.items).toHaveLength(4);
    menu.find((i) => i.label === "Delete")!.command!({} as never);
    expect(actions.delete).toHaveBeenCalled();
  });

  it("archives the link again, and is off without a web address", () => {
    const archiveAgain = vi.fn();
    const entry = (of: LinkItem) =>
      linkMenu(
        of,
        { archiveAgain } as unknown as LinkActionsService,
        vi.fn(),
        "Links",
        collections,
      ).find((i) => i.label === "Archive again")!;
    const saved = link("");
    expect(entry(saved).disabled).toBe(false);
    entry(saved).command!({} as never);
    expect(archiveAgain).toHaveBeenCalledWith(saved);
    expect(entry({ ...saved, url: null }).disabled).toBe(true);
  });

  it("shows the key beside each entry", () => {
    const menu = linkMenu(
      link(""),
      { open: vi.fn() } as unknown as LinkActionsService,
      vi.fn(),
      "Links",
      collections,
    );
    expect(menu.map((i) => [i.label, i.badge])).toEqual([
      ["Edit", "E"],
      ["Pin", "P"],
      ["Mark read", "R"],
      ["Move to collection", "M"],
      ["Open original", "O"],
      ["Copy URL", "C"],
      ["Archive again", undefined],
      ["Delete", "Del"],
    ]);
  });
});
