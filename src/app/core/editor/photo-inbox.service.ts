import { Injectable } from "@angular/core";

/**
 * The way to the system picker of *Photo to inbox* (#1396): its file input is in `PhotoInboxComponent`,
 * which is always in the app, and the command `photo-to-inbox` opens it from here.
 */
@Injectable({ providedIn: "root" })
export class PhotoInboxService {
  private opener: (() => void) | null = null;

  /** Sets what opens the picker. Returns a function that removes it. */
  attach(opener: () => void): () => void {
    this.opener = opener;
    return () => {
      if (this.opener === opener) this.opener = null;
    };
  }

  /** Opens the picker; call it in the user's own event, a web view ignores a later click. */
  pick(): void {
    this.opener?.();
  }
}
