/** The language setting: follow the system, or English, or German (#328). */
export type LanguageSetting = "system" | "en" | "de";

/** A language the app can show: its texts are English in the code, German comes from a translation file. */
export type Language = "en" | "de";

export const LANGUAGE_SETTINGS: readonly LanguageSetting[] = ["system", "en", "de"];

export const DEFAULT_LANGUAGE_SETTING: LanguageSetting = "system";

export function sanitizeLanguageSetting(value: unknown): LanguageSetting {
  return value === "en" || value === "de" ? value : DEFAULT_LANGUAGE_SETTING;
}

/** The language a setting resolves to; "system" is German when the system language starts with `de`, else English. */
export function resolveLanguage(setting: LanguageSetting, systemLanguage: string): Language {
  if (setting === "de" || setting === "en") return setting;
  return /^de(?![a-z])/i.test(systemLanguage.trim()) ? "de" : "en";
}

/** The `LOCALE_ID` of a language. */
export function localeFor(language: Language): string {
  return language === "de" ? "de" : "en-US";
}

/** Where the translation file of a language is served, relative to `index.html`; English has none. */
export function translationUrl(language: Language): string | null {
  return language === "en" ? null : `locale/messages.${language}.json`;
}

/**
 * The messages of a translation file in the JSON format of `extract-i18n`
 * (`{ "locale": "de", "translations": { "<id>": "<text>" } }`); null when the content has another shape.
 */
export function parseTranslations(value: unknown): Record<string, string> | null {
  if (value === null || typeof value !== "object") return null;
  const translations = (value as { translations?: unknown }).translations;
  if (translations === null || typeof translations !== "object" || Array.isArray(translations))
    return null;
  const entries = Object.entries(translations);
  if (!entries.every(([, text]) => typeof text === "string")) return null;
  return Object.fromEntries(entries) as Record<string, string>;
}

export interface TranslationEnv {
  fetchText: (url: string) => Promise<string>;
  load: (translations: Record<string, string>) => void;
  log: (message: string, error?: unknown) => void;
}

/**
 * Loads the translation of a language and returns the language that is in effect. English loads nothing.
 * A translation file that is missing or broken is logged and gives English; this never throws, so the app starts.
 */
export async function loadTranslation(language: Language, env: TranslationEnv): Promise<Language> {
  const url = translationUrl(language);
  if (url === null) return "en";
  try {
    const translations = parseTranslations(JSON.parse(await env.fetchText(url)));
    if (translations === null) throw new Error("no translations in the file");
    env.load(translations);
    return language;
  } catch (err) {
    env.log(`translation ${url} not loaded, using English`, err);
    return "en";
  }
}

/** The language setting inside the content of `settings.json`; "system" when it is missing or not readable. */
export function languageSettingOf(file: string | null): LanguageSetting {
  if (file === null) return DEFAULT_LANGUAGE_SETTING;
  try {
    const parsed: unknown = JSON.parse(file);
    if (parsed === null || typeof parsed !== "object") return DEFAULT_LANGUAGE_SETTING;
    return sanitizeLanguageSetting((parsed as Record<string, unknown>)["language"]);
  } catch {
    return DEFAULT_LANGUAGE_SETTING;
  }
}
