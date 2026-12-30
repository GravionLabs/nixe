import { Injectable, signal } from "@angular/core";

/**
 * The way to the system picker of *Photo to inbox* (#1396): its file input is in `PhotoInboxComponent`,
 * which is always in the app, and the command `photo-to-inbox` opens it from here. The command
 * `scan-to-inbox` starts the document scanner of iOS (#1399) the same way.
 */
@Injectable({ providedIn: "root" })
export class PhotoInboxService {
  private opener: (() => void) | null = null;
  private scanner: (() => void) | null = null;

  /** True while the choice of camera or gallery shows, which only Android has (#1538). */
  readonly choosing = signal(false);

  /** Sets what opens the picker. Returns a function that removes it. */
  attach(opener: () => void): () => void {
    this.opener = opener;
    return () => {
      if (this.opener !== opener) return;
      this.opener = null;
      this.choosing.set(false);
    };
  }

  /** Opens the picker, or asks first; call it in the user's own event, a web view ignores a later click. */
  pick(): void {
    this.opener?.();
  }

  /** Sets what starts the document scanner. Returns a function that removes it. */
  attachScanner(scanner: () => void): () => void {
    this.scanner = scanner;
    return () => {
      if (this.scanner === scanner) this.scanner = null;
    };
  }

  /** Starts the document scanner (iOS). */
  scan(): void {
    this.scanner?.();
  }
}
