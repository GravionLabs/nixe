import { effect, untracked } from "@angular/core";
import type { Signal } from "@angular/core";

/**
 * Runs `run` each time a command counts `requests` up, not for a request made before this view
 * existed. Called in an injection context.
 */
export function onRequest(requests: Signal<number>, run: () => void): void {
  let seen = untracked(requests);
  effect(() => {
    const count = requests();
    if (count === seen) return;
    seen = count;
    untracked(run);
  });
}
