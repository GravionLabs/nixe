import { Injectable, signal } from "@angular/core";

/**
 * Why plugins failed, for the plugin list. Apart from the `PluginHost`, so the settings do not load
 * the editor with it.
 */
@Injectable({ providedIn: "root" })
export class PluginFailures {
  private readonly messages = signal<ReadonlyMap<string, string>>(new Map());

  /** The error of the plugin `id`; null when it did not fail. */
  of(id: string): string | null {
    return this.messages().get(id) ?? null;
  }

  set(id: string, err: unknown): void {
    const message = errorText(err);
    this.messages.update((m) => new Map(m).set(id, message));
  }

  clear(id: string): void {
    if (!this.messages().has(id)) return;
    this.messages.update((m) => new Map([...m].filter(([key]) => key !== id)));
  }
}

/** The text of whatever a plugin threw; it can be a value that has no text. */
function errorText(err: unknown): string {
  try {
    return (err instanceof Error && String(err.message)) || String(err);
  } catch {
    return "unknown error";
  }
}
