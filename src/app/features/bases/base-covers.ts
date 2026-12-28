import { signal } from "@angular/core";

import type { BaseCover } from "../../core/file/backend";
import { coverImage } from "./cover-image";

/** What the cover box of a card shows; both are null for the placeholder. */
export interface ViewCover {
  image: string | null;
  color: string | null;
}

/** The covers of the cards. */
export class BaseCovers {
  /** The addresses of the cover images that could not be loaded in the shown result. */
  private readonly failed = signal<ReadonlySet<string>>(new Set());

  constructor(private readonly vaultRoot: () => string | null) {}

  /** The cover of a card; an image of the vault loads like one in a note. */
  of(cover: BaseCover | null): ViewCover {
    const root = this.vaultRoot();
    if (cover?.type === "color") return { image: null, color: cover.value };
    const image = coverImage(cover, root);
    return { image: image && !this.failed().has(image) ? image : null, color: null };
  }

  /** A cover image that cannot be loaded leaves the placeholder. */
  fail(image: string): void {
    this.failed.update((failed) => new Set(failed).add(image));
  }

  /** An image that was missing may be there now. */
  reset(): void {
    this.failed.set(new Set());
  }
}
