import { registerLocaleData } from "@angular/common";
import localeDe from "@angular/common/locales/de";
import { LOCALE_ID, mergeApplicationConfig, provideAppInitializer } from "@angular/core";
import { loadTranslations } from "@angular/localize";
import { bootstrapApplication } from "@angular/platform-browser";
import { provideHxAppInfo } from "@gravionlabs/helix-app";
import { readTauriVersion } from "@gravionlabs/helix-tauri";
import { AppComponent } from "./app/app.component";
import { appConfig } from "./app/app.config";
import { errorDetail } from "./app/core/i18n/command-error";
import { backend } from "./app/core/file/backend";
import {
  languageSettingOf,
  loadTranslation,
  localeFor,
  resolveLanguage,
} from "./app/core/i18n/language";
import { setUiLocale } from "./app/core/i18n/ui-locale";
import { CaptureComponent } from "./app/features/capture/capture.component";

// The capture window (#118) is the same frontend, started with `#capture`.
const root = location.hash === "#capture" ? CaptureComponent : AppComponent;

/**
 * The translation of the language in the settings is loaded before the app starts (#328), also in the
 * capture window. Whatever goes wrong gives English; the app always starts.
 */
async function startLanguage(): Promise<{ locale: string; problems: string[] }> {
  const problems: string[] = [];
  let file: string | null = null;
  try {
    file = await backend.readAppSettings();
  } catch (err) {
    problems.push(`language setting not read, using the system language: ${errorDetail(err)}`);
  }
  const wanted = resolveLanguage(languageSettingOf(file), navigator.language ?? "");
  const language = await loadTranslation(wanted, {
    fetchText: async (url) => {
      const response = await fetch(url);
      if (!response.ok) throw new Error(`${url}: ${response.status}`);
      return response.text();
    },
    load: (translations) => loadTranslations(translations),
    log: (message, err) => problems.push(`${message}: ${errorDetail(err)}`),
  });
  if (language === "de") registerLocaleData(localeDe);
  const locale = localeFor(language);
  setUiLocale(locale);
  return { locale, problems };
}

// The version comes from Tauri; the channel (`rc`) follows from it.
Promise.all([readTauriVersion(""), startLanguage()])
  .then(([version, { locale, problems }]) =>
    bootstrapApplication(
      root,
      mergeApplicationConfig(appConfig, {
        providers: [
          provideHxAppInfo({ version }),
          { provide: LOCALE_ID, useValue: locale },
          // The log file starts with the app; what went wrong before that goes into it now.
          provideAppInitializer(() => {
            for (const problem of problems) console.warn(problem);
          }),
        ],
      }),
    ),
  )
  .catch((err) => console.error(err));
