/** What `on` returns; `e` is the source, as `Plugin.registerEvent` needs it. */
export interface PluginEventRef {
  readonly e: PluginEvents;
  readonly name: string;
  readonly handler: (...args: unknown[]) => unknown;
}

/** The part of Obsidian's `Events` that Nixe maps. */
export class PluginEvents {
  private readonly refs = new Set<PluginEventRef>();
  private readonly detached = new WeakMap<PluginEventRef, () => void>();

  /** Calls `callback` (with `ctx` as `this`) on every event `name`. */
  on(name: string, callback: (...args: never[]) => unknown, ctx?: unknown): PluginEventRef {
    const run = callback as (...args: unknown[]) => unknown;
    const ref: PluginEventRef = {
      e: this,
      name,
      handler: ctx === undefined ? run : (...args) => run.apply(ctx, args),
    };
    this.refs.add(ref);
    return ref;
  }

  /**
   * Detaches `ref` on disable. Detached earlier, however that happens, its undo leaves the list of
   * the plugin and `then` runs.
   */
  keep(ref: PluginEventRef, onDisable: (undo: () => void) => () => void, then?: () => void): void {
    const forget = onDisable(() => this.offref(ref));
    this.detached.set(ref, () => {
      forget();
      then?.();
    });
  }

  offref(ref: PluginEventRef): void {
    this.refs.delete(ref);
    const then = this.detached.get(ref);
    this.detached.delete(ref);
    then?.();
  }

  /** Runs the handlers of `name`; one that throws or rejects does not stop the others. */
  trigger(name: string, ...args: unknown[]): void {
    const failed = (err: unknown) => console.error(`a plugin failed on the event "${name}"`, err);
    // A copy: a handler can add and remove others.
    const refs = [...this.refs].filter((ref) => ref.name === name);
    for (const ref of refs) {
      try {
        void Promise.resolve(ref.handler(...args)).catch(failed);
      } catch (err) {
        failed(err);
      }
    }
  }
}
