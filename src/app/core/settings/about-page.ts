import type { HxSettingsPage } from "@gravionlabs/helix-app";
import { HX_SETTINGS_GROUP_GENERAL } from "@gravionlabs/helix-app";

import { LOG_LEVELS, sanitizeLogLevel } from "../log/log-level";
import type { SectionSources } from "./builtin-sections";
import type { SettingsService } from "./settings.service";

/** What the About page takes besides the sources of every page. */
export interface AboutSources {
  /** Opens the release notes (#1990). */
  releaseNotes: () => void;
  /** Looks for a newer release (Android, #1627); without it no button is shown. */
  checkUpdates?: () => void;
  /**
   * The log of the phone (#2013). While `active` answers true (the phone layout) the page offers to show and
   * to copy the log, which has no Help menu there, and names no folder: no file manager opens it.
   */
  phoneLog?: { active: () => boolean; show: () => void; copy: () => void };
  /**
   * Hands the log to the share sheet (#2014); given on the iPhone and the iPad whatever the layout, and
   * without it no button is shown.
   */
  shareLog?: () => void;
}

/** The About page: the version, the release notes (#1990), the third-party notices (#1662) and the log. */
export function aboutPage(src: SectionSources, s: SettingsService): HxSettingsPage {
  return {
    id: "about",
    group: HX_SETTINGS_GROUP_GENERAL,
    title: $localize`:@@settings.about.page:About`,
    order: 10,
    sections: () => [
      {
        id: "about",
        items: [
          {
            kind: "readonly",
            id: "version",
            label: $localize`:@@settings.about.version.label:Version`,
            description: $localize`:@@settings.about.version.description:The running version of Nixe.`,
            keywords: ["about", "release", "build"],
            value: () => src.version() || $localize`:@@settings.common.unknown:Unknown`,
          },
          ...(src.checkUpdates
            ? [
                {
                  kind: "action" as const,
                  id: "check-updates",
                  label: $localize`:@@settings.about.updates.label:Updates`,
                  description: $localize`:@@settings.about.updates.description:Asks GitHub for a newer release and links to its APK. Nixe never checks on its own.`,
                  keywords: ["about", "update", "release", "apk"],
                  buttonLabel: $localize`:@@settings.about.updates.button:Check for updates`,
                  severity: "secondary" as const,
                  run: () => src.checkUpdates?.(),
                },
              ]
            : []),
          {
            kind: "action",
            id: "release-notes",
            label: $localize`:@@settings.about.releaseNotes.label:Release notes`,
            description: $localize`:@@settings.about.releaseNotes.description:What each version changed. Read from GitHub when you open them.`,
            keywords: ["about", "release", "changelog", "what's new", "update"],
            buttonLabel: $localize`:@@command.showReleaseNotes:Show release notes`,
            severity: "secondary",
            run: () => src.releaseNotes(),
          },
          {
            kind: "action",
            id: "licenses",
            label: $localize`:@@settings.about.licenses.label:Licenses`,
            description: $localize`:@@settings.about.licenses.description:The third-party packages of Nixe with their licenses and copyright notices.`,
            keywords: ["about", "license", "copyright", "third-party", "open source"],
            buttonLabel: $localize`:@@settings.about.licenses.button:Show licenses`,
            severity: "secondary",
            run: () => src.licenses(),
          },
          ...(src.phoneLog?.active()
            ? [
                {
                  kind: "action" as const,
                  id: "show-log",
                  label: $localize`:@@command.showLog:Show log`,
                  description: $localize`:@@settings.about.showLog.description:Opens nixe.log as a read-only text.`,
                  keywords: ["log", "about", "bug report", "debug"],
                  buttonLabel: $localize`:@@command.showLog:Show log`,
                  severity: "secondary" as const,
                  run: () => src.phoneLog?.show(),
                },
                {
                  kind: "action" as const,
                  id: "copy-log",
                  label: $localize`:@@command.copyLog:Copy log`,
                  description: $localize`:@@settings.about.copyLog.description:Puts the last lines of nixe.log on the clipboard for a bug report.`,
                  keywords: ["log", "about", "bug report", "debug", "clipboard"],
                  buttonLabel: $localize`:@@command.copyLog:Copy log`,
                  severity: "secondary" as const,
                  run: () => src.phoneLog?.copy(),
                },
              ]
            : src.logFolder?.()
              ? [
                  {
                    kind: "readonly" as const,
                    id: "log-folder",
                    label: $localize`:@@settings.about.logFolder.label:Log folder`,
                    description: $localize`:@@settings.about.logFolder.description:Where nixe.log is. Help → Reveal Log Folder opens it.`,
                    keywords: ["log", "about", "bug report", "debug"],
                    value: () => src.logFolder?.() ?? "",
                  },
                ]
              : []),
          ...(src.shareLog
            ? [
                {
                  kind: "action" as const,
                  id: "share-log",
                  label: $localize`:@@settings.about.shareLog.label:Share log`,
                  description: $localize`:@@settings.about.shareLog.description:Opens the share sheet with the last lines of nixe.log for a bug report.`,
                  keywords: ["log", "about", "bug report", "debug", "share"],
                  buttonLabel: $localize`:@@settings.about.shareLog.label:Share log`,
                  severity: "secondary" as const,
                  run: () => src.shareLog?.(),
                },
              ]
            : []),
          {
            kind: "select",
            id: "log-level",
            label: $localize`:@@settings.about.logLevel.label:Log level`,
            description: $localize`:@@settings.about.logLevel.description:How much nixe.log records. It applies at once. The environment variable NIXE_LOG, when set, wins.`,
            keywords: ["log", "debug", "verbose", "errors", "warn", "info"],
            options: LOG_LEVELS.map((v) => ({ value: v, label: v })),
            get: () => s.logLevel(),
            set: (v: string) => s.logLevel.set(sanitizeLogLevel(v)),
          },
        ],
      },
    ],
  };
}
