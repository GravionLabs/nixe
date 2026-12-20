import type { HxMenuItem } from "@gravionlabs/helix-ui";

import type { PaletteChoice } from "../../core/commands/palette.service";
import type { LinkActionsService } from "./link-actions.service";
import { basename } from "../../core/markdown/paths";
import type { CollectionRow, LinkItem } from "./link-list";

/**
 * The links folder and every collection as menu entries, nested as in the navigation; `here`
 * marks a collection as the current one, which is off. `collections` is sorted by path, a
 * collection after its parent. `move` gets the folder relative to the vault.
 */
function placesMenu(
  here: (collection: string) => boolean,
  move: (folder: string) => unknown,
  linksFolder: string,
  collections: readonly CollectionRow[],
): HxMenuItem[] {
  const entry = (collection: string, name: string): HxMenuItem => {
    const current = here(collection);
    return {
      label: `${current ? "✓ " : ""}${name}`,
      disabled: current,
      command: () => void move(collection ? `${linksFolder}/${collection}` : linksFolder),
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
  return [entry("", basename(linksFolder) || linksFolder), ...below("")];
}

/**
 * The submenu "Move to collection": the links folder and every collection, nested as in the
 * navigation. The collection the link is in is marked and off.
 */
export function moveMenu(
  link: LinkItem,
  actions: LinkActionsService,
  linksFolder: string,
  collections: readonly CollectionRow[],
): HxMenuItem[] {
  return [
    ...placesMenu(
      (collection) => link.collection === collection,
      (folder) => actions.move(link, folder),
      linksFolder,
      collections,
    ),
    {
      label: $localize`:@@links.collection.new:New collection…`,
      command: () => actions.open("move", link.path, true),
    },
  ];
}

/**
 * "Move to collection" of the bar above several selected links (#1028): the places of
 * `moveMenu`; the collection all of them are in is off. `move` moves the whole selection.
 */
export function moveAllMenu(
  links: readonly LinkItem[],
  move: (folder: string) => unknown,
  linksFolder: string,
  collections: readonly CollectionRow[],
): HxMenuItem[] {
  return placesMenu(
    (collection) => links.length > 0 && links.every((link) => link.collection === collection),
    move,
    linksFolder,
    collections,
  );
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
      label: $localize`:@@links.collection.new:New collection…`,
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
    item($localize`:@@links.menu.edit:Edit`, () => actions.open("edit", link.path), false, "E"),
    item(
      link.pinned ? $localize`:@@links.menu.unpin:Unpin` : $localize`:@@links.menu.pin:Pin`,
      () => actions.setPinned(link, !link.pinned),
      false,
      "P",
    ),
    item(
      link.status === "read"
        ? $localize`:@@links.menu.markUnread:Mark unread`
        : $localize`:@@links.menu.markRead:Mark read`,
      () => toggle(link),
      false,
      "R",
    ),
    {
      label: $localize`:@@links.menu.moveToCollection:Move to collection`,
      badge: "M",
      items: moveMenu(link, actions, linksFolder, collections),
    },
    item(
      $localize`:@@links.menu.openOriginal:Open original`,
      () => actions.openOriginal(link),
      !link.url,
      "O",
    ),
    item($localize`:@@links.menu.copyUrl:Copy URL`, () => actions.copyUrl(link), !link.url, "C"),
    item(
      $localize`:@@links.menu.archiveAgain:Archive again`,
      () => actions.archiveAgain(link),
      !link.url,
    ),
    item($localize`:@@links.menu.delete:Delete`, () => actions.delete(link), false, "Del"),
  ];
}
