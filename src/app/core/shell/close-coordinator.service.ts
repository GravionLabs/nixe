import { Injectable } from "@angular/core";
import { getCurrentWindow } from "@tauri-apps/api/window";

/** A step of the close: a write that must land, or the sync on quit. */
export type CloseStep = () => unknown;

/** Longest the close waits for the writes (editors, folds, bases) before it goes on. */
export const FLUSH_TIMEOUT_MS = 10_000;
/** Longest the close waits for a last step (the sync on quit holds itself to 15 s). */
export const LAST_TIMEOUT_MS = 20_000;

/**
 * Owns the one close listener of the desktop window. Tauri destroys the window as soon as a
 * listener returns without `preventDefault`, so the components do not listen themselves: they
 * register their flush here. A close prevents the default, awaits every flush, then the last
 * steps (the sync on quit), and destroys the window once. A step that rejects or hangs is
 * logged and does not keep the window open.
 */
@Injectable({ providedIn: "root" })
export class CloseCoordinatorService {
  private readonly flushes = new Set<CloseStep>();
  private readonly lasts = new Set<CloseStep>();
  private closing: Promise<void> | null = null;

  /** A write that must land before the window closes. Returns the unregister. */
  register(flush: CloseStep): () => void {
    const own: CloseStep = () => flush();
    this.flushes.add(own);
    return () => this.flushes.delete(own);
  }

  /** A step that runs after every flush has landed (the sync on quit). Returns the unregister. */
  registerLast(step: CloseStep): () => void {
    const own: CloseStep = () => step();
    this.lasts.add(own);
    return () => this.lasts.delete(own);
  }

  /** Listens to the close request of the desktop window. */
  async listen(): Promise<void> {
    const win = getCurrentWindow();
    await win.onCloseRequested(async (event) => {
      event.preventDefault();
      // A second request while closing waits for the first one, which destroys the window.
      if (this.closing) return this.closing;
      this.closing = (async () => {
        await this.settle();
        await win.destroy().catch((err: unknown) => console.warn("close: destroy failed", err));
      })().finally(() => (this.closing = null));
      return this.closing;
    });
  }

  /** Runs every flush, then every last step. Never throws. */
  async settle(): Promise<void> {
    await Promise.all([...this.flushes].map((step) => bounded(step, FLUSH_TIMEOUT_MS)));
    await Promise.all([...this.lasts].map((step) => bounded(step, LAST_TIMEOUT_MS)));
  }
}

async function bounded(step: CloseStep, ms: number): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<"timeout">((resolve) => {
    timer = setTimeout(() => resolve("timeout"), ms);
  });
  try {
    const outcome = await Promise.race([Promise.resolve().then(step), timeout]);
    if (outcome === "timeout") console.warn(`close: a step took longer than ${ms} ms, closing`);
  } catch (err) {
    console.warn("close: a step failed, closing", err);
  } finally {
    clearTimeout(timer);
  }
}
