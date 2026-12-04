import { describe, expect, it, vi } from "vitest";
import {
  languageSettingOf,
  loadTranslation,
  localeFor,
  parseTranslations,
  resolveLanguage,
  sanitizeLanguageSetting,
  translationUrl,
} from "./language";

describe("language setting", () => {
  it("keeps the three values and falls back to system", () => {
    expect(sanitizeLanguageSetting("en")).toBe("en");
    expect(sanitizeLanguageSetting("de")).toBe("de");
    expect(sanitizeLanguageSetting("system")).toBe("system");
    expect(sanitizeLanguageSetting("fr")).toBe("system");
    expect(sanitizeLanguageSetting(3)).toBe("system");
  });

  it("resolves system to German when the system language starts with de, else English", () => {
    expect(resolveLanguage("system", "de")).toBe("de");
    expect(resolveLanguage("system", "de-CH")).toBe("de");
    expect(resolveLanguage("system", "DE_AT")).toBe("de");
    expect(resolveLanguage("system", "en-US")).toBe("en");
    expect(resolveLanguage("system", "dk")).toBe("en");
    expect(resolveLanguage("system", "")).toBe("en");
  });

  it("an explicit choice wins over the system", () => {
    expect(resolveLanguage("en", "de-DE")).toBe("en");
    expect(resolveLanguage("de", "en-US")).toBe("de");
  });

  it("gives the locale id and the file of a language", () => {
    expect(localeFor("de")).toBe("de");
    expect(localeFor("en")).toBe("en-US");
    expect(translationUrl("en")).toBeNull();
    expect(translationUrl("de")).toBe("locale/messages.de.json");
  });

  it("reads the language out of the settings file, with system for anything unreadable", () => {
    expect(languageSettingOf('{"language":"de"}')).toBe("de");
    expect(languageSettingOf('{"theme":"dark"}')).toBe("system");
    expect(languageSettingOf("{broken")).toBe("system");
    expect(languageSettingOf("[1]")).toBe("system");
    expect(languageSettingOf("null")).toBe("system");
    expect(languageSettingOf(null)).toBe("system");
  });
});

describe("parseTranslations", () => {
  it("takes the translations of the extract-i18n json format", () => {
    expect(parseTranslations({ locale: "de", translations: { a: "b" } })).toEqual({ a: "b" });
  });
  it("rejects other shapes", () => {
    expect(parseTranslations(null)).toBeNull();
    expect(parseTranslations({})).toBeNull();
    expect(parseTranslations({ translations: [] })).toBeNull();
    expect(parseTranslations({ translations: { a: 1 } })).toBeNull();
  });
});

describe("loadTranslation", () => {
  const env = (text: string | Error) => ({
    fetchText: vi.fn(async () => {
      if (text instanceof Error) throw text;
      return text;
    }),
    load: vi.fn(),
    log: vi.fn(),
  });

  it("loads nothing for English", async () => {
    const e = env("{}");
    expect(await loadTranslation("en", e)).toBe("en");
    expect(e.fetchText).not.toHaveBeenCalled();
    expect(e.load).not.toHaveBeenCalled();
  });

  it("loads the German translation", async () => {
    const e = env('{"locale":"de","translations":{"x":"y"}}');
    expect(await loadTranslation("de", e)).toBe("de");
    expect(e.fetchText).toHaveBeenCalledWith("locale/messages.de.json");
    expect(e.load).toHaveBeenCalledWith({ x: "y" });
    expect(e.log).not.toHaveBeenCalled();
  });

  it("falls back to English and logs when the file cannot be fetched", async () => {
    const e = env(new Error("404"));
    expect(await loadTranslation("de", e)).toBe("en");
    expect(e.log).toHaveBeenCalledOnce();
    expect(e.load).not.toHaveBeenCalled();
  });

  it("falls back to English and logs when the file is broken", async () => {
    for (const text of ["{broken", "[]", '{"translations":{"a":1}}']) {
      const e = env(text);
      expect(await loadTranslation("de", e)).toBe("en");
      expect(e.log).toHaveBeenCalledOnce();
      expect(e.load).not.toHaveBeenCalled();
    }
  });

  it("falls back to English and logs when loading throws", async () => {
    const e = env('{"translations":{"a":"b"}}');
    e.load.mockImplementation(() => {
      throw new Error("bad");
    });
    expect(await loadTranslation("de", e)).toBe("en");
    expect(e.log).toHaveBeenCalledOnce();
  });
});
