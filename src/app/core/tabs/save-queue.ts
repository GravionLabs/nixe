/**
 * Orders the watch moves of `TabsService` behind the saves of the tabs it leaves. The core allows a
 * write outside the vault only in the folder of the watched note, so the watch must not move before
 * the left note is written (#1597). A failed save does not hold back what follows.
 */
export class SaveQueue {
  private tail: Promise<void> | null = null;

  /** Waits for a save that is already under way (none: `undefined`) before the next task runs. */
  awaitSave(save: Promise<unknown> | undefined): void {
    if (save) this.run(() => save);
  }

  /** Runs `task` at once when nothing is queued, else after everything queued before. */
  run(task: () => Promise<unknown>): void {
    const run = this.tail ? this.tail.then(task) : task();
    const done = run.then(
      () => undefined,
      () => undefined,
    );
    this.tail = done;
    void done.then(() => {
      if (this.tail === done) this.tail = null;
    });
  }
}
