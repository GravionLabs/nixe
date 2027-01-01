import type { ApplicationConfig } from "@angular/core";
import {
  Injector,
  inject,
  isDevMode,
  provideAppInitializer,
  provideBrowserGlobalErrorListeners,
} from "@angular/core";

import {
  HX_UPDATE_BACKEND,
  HX_UPDATE_BEFORE_INSTALL,
  provideHxSettings,
} from "@gravionlabs/helix-app";
import { providePlatform, provideTauriReleaseNotes } from "@gravionlabs/helix-tauri";
import { provideHxTheme } from "@gravionlabs/helix-ui";

import { AppearanceService } from "./core/appearance/appearance.service";
import { detectAppOs } from "./core/appearance/app-os";
import { EpubTabsService } from "./core/epub/epub-tabs.service";
import { LogService } from "./core/log/log.service";
import { PdfTabsService } from "./core/pdf/pdf-tabs.service";
import { PluginRuntime } from "./core/plugins/plugin-runtime";
import { SettingsService } from "./core/settings/settings.service";
import { HX_SETTINGS_OPTIONS } from "./core/settings/settings-options";
import { PDF_OPENER } from "./core/tabs/pdf-opener";
import { ACTIVE_TAB_PROVIDERS } from "./core/tabs/tabs.service";
import { updateBackend } from "./core/updater/android-update";
import { provideReleaseNotes } from "./core/updater/release-notes-options";
import { saveBeforeInstall } from "./core/updater/save-before-install";

export const appConfig: ApplicationConfig = {
  providers: [
    provideBrowserGlobalErrorListeners(),
    // `data-platform` on the root element, which `getHxPlatform()` reads (#1402).
    providePlatform(detectAppOs()),
    // console.error, console.warn and the uncaught errors that Angular reports go to the log file (#411).
    provideAppInitializer(() => inject(LogService).start()),
    // The settings file is read before the app starts, so the first screen already has them.
    provideAppInitializer(() => inject(SettingsService).load()),
    // Themes and snippets are applied from the first screen on and read again when their files change.
    provideAppInitializer(() => inject(AppearanceService).start()),
    // The enabled plugins of the open vault run in the main window only, not in the capture window.
    provideAppInitializer(() => {
      if (location.hash !== "#capture") inject(PluginRuntime);
    }),
    // The theme choice lives in the settings file, so HxTheme remembers nothing itself.
    provideHxTheme({ storageKey: null }),
    // The helix Appearance page (mode, density, UI font) keeps its values in the settings file too (#728).
    provideHxSettings(HX_SETTINGS_OPTIONS),
    // The update service calls the Rust plugin, on Android the release check; without this it never
    // finds an update and shows no error.
    { provide: HX_UPDATE_BACKEND, useFactory: updateBackend },
    // The open note is saved before an update is installed; the app version is provided in `main.ts`.
    { provide: HX_UPDATE_BEFORE_INSTALL, useFactory: saveBeforeInstall },
    // The release notes of helix; GitHub is reached only when they are opened.
    provideReleaseNotes(),
    provideTauriReleaseNotes(),
    // The demo build and `ng serve` (never the release build) offer the e2e tests and the
    // screenshots a way to open a book or a PDF without a link.
    provideAppInitializer(() => {
      if (!isDevMode()) return;
      const injector = inject(Injector);
      (window as unknown as { __nixeDev?: object }).__nixeDev = {
        openEpub: (path: string) =>
          injector
            .get(EpubTabsService)
            .open(path)
            .then(() => undefined),
        openPdf: (path: string) =>
          injector
            .get(PdfTabsService)
            .open(path)
            .then(() => undefined),
      };
    }),
    ...ACTIVE_TAB_PROVIDERS,
    { provide: PDF_OPENER, useExisting: PdfTabsService },
  ],
};
