import { Injectable, signal } from "@angular/core";

/**
 * Whether the phone frame shows the app (#1442). `MobileShellComponent` sets it while it lives, so a view
 * does not decide again what `isMobileLayout` decided. A service and not a token of the shell: the view of a
 * tab is created with the injector of its tab, which does not reach the shell.
 */
@Injectable({ providedIn: "root" })
export class MobileShellService {
  readonly active = signal(false);
}
