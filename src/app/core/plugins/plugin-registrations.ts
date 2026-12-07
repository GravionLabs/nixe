/**
 * Everything one run of a plugin registered, as the functions that undo it. Whatever adds to a
 * registry of the app for a plugin hands its undo function to `add`.
 */
export class PluginRegistrations {
  private undos: (() => unknown)[] = [];
  private isClosed = false;

  /** True once everything was undone: the plugin no longer runs. */
  get closed(): boolean {
    return this.isClosed;
  }

  /**
   * Keeps `undo` for `close`. A plugin that was disabled can still run, for example after an
   * `await` in `onload`: what it registers then is undone at once.
   */
  add(undo: () => unknown): void {
    if (this.isClosed) undo();
    else this.undos.push(undo);
  }

  /** Undoes everything, the last one first. Returns the errors of those that failed. */
  close(): unknown[] {
    this.isClosed = true;
    const undos = this.undos.reverse();
    this.undos = [];
    const errors: unknown[] = [];
    for (const undo of undos) {
      try {
        undo();
      } catch (err) {
        errors.push(err);
      }
    }
    return errors;
  }
}
