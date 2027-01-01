import { Injector, inject, type Provider } from "@angular/core";
import { HX_RELEASE_NOTES_LINK_OPENER, provideHxReleaseNotes } from "@gravionlabs/helix-app";

import { OpenerService } from "../dialog/opener.service";
import { SettingsService } from "../settings/settings.service";
import { AppActionsService } from "../shell/app-actions.service";
import { lastSeenVersionStorage } from "./last-seen-version-storage";

/** Where all releases are, also those the dialog does not list. */
export const RELEASES_URL = "https://github.com/GravionLabs/nixe/releases";

/**
 * The release notes of helix (`HxReleaseNotesService`, #2212). helix reads the options while it
 * creates the service, in an injection context and after the translations are loaded, so the getters
 * translate and inject there.
 */
const OPTIONS: NonNullable<Parameters<typeof provideHxReleaseNotes>[0]> = {
  releasesUrl: RELEASES_URL,
  get texts() {
    return {
      title: $localize`:@@releaseNotes.title:Release notes (from GitHub)`,
      close: $localize`:@@releaseNotes.close:Close`,
      allReleases: $localize`:@@releaseNotes.all:All releases on GitHub`,
      loading: $localize`:@@releaseNotes.loading:Loading from GitHub…`,
      failed: $localize`:@@releaseNotes.failed:The release notes could not be read from GitHub. Without a network, read them later on the releases page.`,
      empty: $localize`:@@releaseNotes.empty:There are no release notes to show.`,
      updated: (version: string) =>
        $localize`:@@releaseNotes.updated:Nixe was updated to ${version}:version:`,
      whatsNew: $localize`:@@releaseNotes.whatsNew:What's new (from GitHub)`,
    };
  },
  get storage() {
    return lastSeenVersionStorage(inject(SettingsService).lastSeenVersion);
  },
};

/** The backend comes from `provideTauriReleaseNotes()`. */
export function provideReleaseNotes(): Provider[] {
  return [
    ...provideHxReleaseNotes(OPTIONS),
    {
      provide: HX_RELEASE_NOTES_LINK_OPENER,
      useFactory: () => {
        const injector = inject(Injector);
        return async (url: string) => {
          const opener = injector.get(OpenerService);
          await injector.get(AppActionsService).run(() => opener.openUrl(url));
        };
      },
    },
  ];
}
