import { Injectable, signal } from "@angular/core";

/**
 * The parts of Obsidian's API the plugins used that Nixe does not map, for the plugin list. Apart
 * from the `PluginHost`, so the settings do not load the editor with it.
 */
@Injectable({ providedIn: "root" })
export class PluginUnmapped {
  private readonly names = new Map<string, ReadonlySet<string>>();
  private readonly changes = signal(0);
  private pending = false;

  /** The names the run of the plugin `id` touched so far, sorted; follows later ones. */
  of(id: string): readonly string[] {
    this.changes();
    return [...(this.names.get(id) ?? [])].sort();
  }

  /** Forgets the names of `id` and returns what its new run reports them to. */
  start(id: string): (name: string) => void {
    const names = new Set<string>();
    this.names.set(id, names);
    this.changed();
    return (name) => {
      if (names.has(name)) return;
      names.add(name);
      // A run that ended reports to a set that is not listed any more.
      if (this.names.get(id) === names) this.changed();
    };
  }

  clear(id: string): void {
    if (this.names.delete(id)) this.changed();
  }

  /**
   * Tells the readers in a microtask: a plugin can touch the API while Angular computes or renders
   * (the `checkCallback` of a command in the palette), where no signal can be written.
   */
  private changed(): void {
    if (this.pending) return;
    this.pending = true;
    queueMicrotask(() => {
      this.pending = false;
      this.changes.update((n) => n + 1);
    });
  }
}
