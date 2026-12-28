import type { HxMenuItem } from "@gravionlabs/helix-ui";

import { basename } from "../../core/markdown/paths";
import type { CollectionActionsService } from "./collection-actions.service";
import {
  COLLECTION_COLORS,
  colorName,
  colorOf,
  type CollectionColor,
} from "../../core/links/collection-colors";

// The menu gives the focus back to its row after the command; the edit starts after that, or the
// field would lose the focus at once and end the edit.
const later = (action: () => void): void => void setTimeout(action);

/** The context menu of a collection in the navigation column. */
export function collectionMenu(
  collection: string,
  actions: CollectionActionsService,
): HxMenuItem[] {
  const current = colorOf(actions.colors(), collection);
  const choice = (color: CollectionColor | null): HxMenuItem => ({
    label: `${color === current ? "✓ " : ""}${color === null ? $localize`:@@links.color.default:Default` : colorName(color)}`,
    command: () => void actions.setColor(collection, color),
  });
  const entries: HxMenuItem[] = [
    {
      label: $localize`:@@links.menu.rename:Rename`,
      command: () => later(() => actions.beginRename(collection)),
    },
    {
      label: $localize`:@@links.collection.move:Move…`,
      command: () => later(() => actions.moving.set(collection)),
    },
    {
      label: $localize`:@@links.menu.color:Color`,
      items: [null, ...COLLECTION_COLORS].map(choice),
    },
    {
      label: $localize`:@@links.menu.newSubcollection:New subcollection`,
      command: () => later(() => actions.beginNew(collection)),
    },
    {
      label: $localize`:@@links.menu.exportBookmarks:Export as bookmarks…`,
      command: () => void actions.exportCollection(collection),
    },
    {
      label: $localize`:@@links.menu.delete:Delete`,
      command: () => void actions.delete(collection),
    },
  ];
  // An entry with children on the first level is a group heading, here the name of the
  // collection; one level down "Color" opens as a submenu, which fits into a low window.
  return [{ label: basename(collection), items: entries }];
}
