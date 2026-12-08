import type { HxMenuItem } from "@gravionlabs/helix-ui";

import { basename } from "../../core/markdown/paths";
import type { CollectionActionsService } from "./collection-actions.service";
import { COLLECTION_COLORS, colorOf, type CollectionColor } from "./collection-colors";

// The menu gives the focus back to its row after the command; the edit starts after that, or the
// field would lose the focus at once and end the edit.
const later = (action: () => void): void => void setTimeout(action);

const label = (color: string): string => color.charAt(0).toUpperCase() + color.slice(1);

/** The context menu of a collection in the navigation column. */
export function collectionMenu(
  collection: string,
  actions: CollectionActionsService,
): HxMenuItem[] {
  const current = colorOf(actions.colors(), collection);
  const choice = (color: CollectionColor | null): HxMenuItem => ({
    label: `${color === current ? "✓ " : ""}${color === null ? "Default" : label(color)}`,
    command: () => void actions.setColor(collection, color),
  });
  const entries: HxMenuItem[] = [
    { label: "Rename", command: () => later(() => actions.beginRename(collection)) },
    {
      label: $localize`:@@links.collection.move:Move…`,
      command: () => later(() => actions.moving.set(collection)),
    },
    { label: "Color", items: [null, ...COLLECTION_COLORS].map(choice) },
    { label: "New subcollection", command: () => later(() => actions.beginNew(collection)) },
    { label: "Export as bookmarks…", command: () => void actions.exportCollection(collection) },
    { label: "Delete", command: () => void actions.delete(collection) },
  ];
  // An entry with children on the first level is a group heading, here the name of the
  // collection; one level down "Color" opens as a submenu, which fits into a low window.
  return [{ label: basename(collection), items: entries }];
}
