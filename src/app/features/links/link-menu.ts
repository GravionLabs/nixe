import type { HxMenuItem } from "@gravionlabs/helix-ui";

import type { PaletteChoice } from "../../core/commands/palette.service";
import type { LinkActionsService } from "./link-actions.service";
import { basename } from "../../core/markdown/paths";
import type { CollectionRow, LinkItem } from "./link-list";

/**
 * The submenu "Move to collection": the links folder and every collection, nested as in the
 * navigation. The collection the link is in is marked and off. `collections` is sorted by path,
 * a collection after its parent.
 */
export function moveMenu(
  link: LinkItem,
  actions: LinkActionsService,
  linksFolder: string,
  collections: readonly CollectionRow[],
): HxMenuItem[] {
  const entry = (collection: string, name: string): HxMenuItem => {
    const here = link.collection === collection;
    return {
      label: `${here ? "✓ " : ""}${name}`,
      disabled: here,
      command: () =>
        void actions.move(link, collection ? `${linksFolder}/${collection}` : linksFolder),
    };
  };
  const below = (parent: string): HxMenuItem[] =>
    collections
      .filter(
        (row) =>
          (parent ? row.path.startsWith(`${parent}/`) : true) &&
          row.depth === (parent ? parent.split("/").length : 0),
      )
      .map((row) => {
        const children = below(row.path);
        // A collection with sub collections opens a submenu; its first entry is the collection.
        return children.length
          ? { label: row.name, items: [entry(row.path, row.name), ...children] }
          : entry(row.path, row.name);
      });
  return [
    entry("", basename(linksFolder) || linksFolder),
    ...below(""),
    {
      label: "New collection…",
      command: () => actions.open("move", link.path, true),
    },
  ];
}

/**
 * The entries of the second palette step "Move link to collection": the same places as
 * `moveMenu`, flat, a sub collection named by its whole path. The current one is `current`.
 */
export function moveChoices(
  link: LinkItem,
  actions: LinkActionsService,
  linksFolder: string,
  collections: readonly CollectionRow[],
): PaletteChoice[] {
  const choice = (collection: string, label: string): PaletteChoice => ({
    label,
    current: link.collection === collection,
    run: () => actions.move(link, collection ? `${linksFolder}/${collection}` : linksFolder),
  });
  return [
    choice("", basename(linksFolder) || linksFolder),
    ...collections.map((row) => choice(row.path, row.path.split("/").join(" / "))),
    {
      label: "New collection…",
      run: () => actions.open("move", link.path, true),
    },
  ];
}

/** The "…" menu of a card or row. `toggle` marks the link read or unread. */
export function linkMenu(
  link: LinkItem,
  actions: LinkActionsService,
  toggle: (link: LinkItem) => unknown,
  linksFolder: string,
  collections: readonly CollectionRow[],
): HxMenuItem[] {
  const item = (
    label: string,
    command: () => unknown,
    disabled = false,
    key?: string,
  ): HxMenuItem => ({
    label,
    disabled,
    ...(key ? { badge: key } : {}),
    command: () => void command(),
  });
  return [
    item("Edit", () => actions.open("edit", link.path), false, "E"),
    item(link.pinned ? "Unpin" : "Pin", () => actions.setPinned(link, !link.pinned), false, "P"),
    item(link.status === "read" ? "Mark unread" : "Mark read", () => toggle(link), false, "R"),
    {
      label: "Move to collection",
      badge: "M",
      items: moveMenu(link, actions, linksFolder, collections),
    },
    item("Open original", () => actions.openOriginal(link), !link.url, "O"),
    item("Copy URL", () => actions.copyUrl(link), !link.url, "C"),
    item("Delete", () => actions.delete(link), false, "Del"),
  ];
}
