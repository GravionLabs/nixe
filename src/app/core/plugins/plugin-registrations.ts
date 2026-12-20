import type { ObsidianEventRef } from "./obsidian-api";

/** Where a view keeps what it registered; a symbol, so no member of a plugin's view replaces it. */
export const VIEW_REGISTRATIONS = Symbol("view registrations");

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

  /** How many undo functions wait for `close`. */
  get size(): number {
    return this.undos.length;
  }

  /**
   * Keeps `undo` for `close`. A plugin that was disabled can still run, for example after an
   * `await` in `onload`: what it registers then is undone at once. Returns the function that
   * drops `undo` without running it, for what was undone earlier.
   */
  add(undo: () => unknown): () => void {
    if (this.isClosed) {
      undo();
      return () => {};
    }
    // Its own function: the same `undo` can be added twice.
    const entry = () => undo();
    this.undos.push(entry);
    return () => {
      const index = this.undos.indexOf(entry);
      if (index >= 0) this.undos.splice(index, 1);
    };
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

/**
 * What one view registered: released when the view closes, at the latest with the registrations of
 * its plugin. A released view undoes what it registers at once, until it is opened again.
 */
export class ViewRegistrations {
  private current: PluginRegistrations | null = null;
  /** Takes the scope out of the registrations of the plugin. */
  private forget: () => void = () => {};

  /** `attach` adds to the registrations of the plugin. */
  constructor(private readonly attach: (undo: () => void) => () => void) {}

  add(undo: () => unknown): void {
    this.scope().add(undo);
  }

  /** The view opens: after a release it keeps registrations again. */
  open(): void {
    if (this.current?.closed) this.current = null;
  }

  /** Releases everything. Returns the errors of the undo functions that failed. */
  release(): unknown[] {
    const scope = this.scope();
    this.forget();
    return scope.close();
  }

  private scope(): PluginRegistrations {
    if (this.current) return this.current;
    const scope = new PluginRegistrations();
    this.current = scope;
    this.forget = this.attach(() => {
      const errors = scope.close();
      if (errors.length > 0) throw errors[0];
    });
    return scope;
  }
}

/** The `register*` methods of a view (Obsidian's `Component`): undone when the view closes. */
export class ViewComponent {
  readonly [VIEW_REGISTRATIONS]: ViewRegistrations;

  constructor(attach: (undo: () => void) => () => void) {
    this[VIEW_REGISTRATIONS] = new ViewRegistrations(attach);
  }

  register(undo: () => unknown): void {
    this[VIEW_REGISTRATIONS].add(undo);
  }

  registerEvent(ref: ObsidianEventRef | undefined): void {
    this.register(() => ref?.e?.offref?.(ref));
  }

  registerDomEvent(
    target: EventTarget,
    type: string,
    handler: EventListener,
    options?: boolean | AddEventListenerOptions,
  ): void {
    target.addEventListener(type, handler, options);
    this.register(() => target.removeEventListener(type, handler, options));
  }

  registerInterval(id: number): number {
    this.register(() => clearInterval(id));
    return id;
  }
}
