import { convertFileSrc } from "@tauri-apps/api/core";

import type { BaseCover } from "../../core/file/backend";
import { basename, isUncPath, joinPath } from "../../core/markdown/paths";

/** The address the image of a card cover or of `image()` loads from; null for a color and without a cover. */
export function coverImage(cover: BaseCover | null, root: string | null): string | null {
  if (cover?.type === "url") return cover.value;
  // An image of the vault loads like one in a note.
  if (cover?.type === "path" && root && !isUncPath(cover.value))
    return convertFileSrc(joinPath(root, cover.value));
  return null;
}

/** The name of the file of an image, its alternative text. */
export function imageName(cover: BaseCover): string {
  if (cover.type !== "url") return basename(cover.value);
  const name = basename(cover.value.split(/[?#]/)[0] ?? "");
  try {
    return decodeURIComponent(name);
  } catch {
    return name;
  }
}
