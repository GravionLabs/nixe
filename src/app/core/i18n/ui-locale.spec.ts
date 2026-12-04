import { afterEach, describe, expect, it } from "vitest";

import { pluralForm, setUiLocale, uiLocale } from "./ui-locale";

describe("ui locale", () => {
  afterEach(() => setUiLocale("en-US"));

  it("is English until it is set", () => {
    expect(uiLocale()).toBe("en-US");
  });

  it("picks the plural form of the language", () => {
    expect(pluralForm(1)).toBe("one");
    expect(pluralForm(0)).toBe("other");
    expect(pluralForm(2)).toBe("other");
    setUiLocale("de");
    expect(uiLocale()).toBe("de");
    expect(pluralForm(1)).toBe("one");
    expect(pluralForm(5)).toBe("other");
  });
});
