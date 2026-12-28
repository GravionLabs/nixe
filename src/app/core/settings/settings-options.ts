import { inject } from "@angular/core";
import type { HxSettingsOptions } from "@gravionlabs/helix-app";

import { SettingsService } from "./settings.service";

/**
 * The options of `provideHxSettings` with the store of `SettingsService`, so the helix Appearance page reads and
 * writes the settings file and nothing goes to `localStorage`, and with nixe's sections of that page (#730).
 * helix reads `appearance` once while it sets up its settings, in an injection context, so the getter injects the
 * service there.
 */
export const HX_SETTINGS_OPTIONS: HxSettingsOptions = {
  get appearance() {
    const settings = inject(SettingsService);
    return {
      store: settings.appearanceStore,
      extraSections: () => settings.appearanceSections()(),
    };
  },
};
