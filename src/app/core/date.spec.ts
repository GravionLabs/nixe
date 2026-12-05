import { afterEach, describe, expect, it } from "vitest";

import { displayDate } from "./date";
import { setUiLocale } from "./i18n/ui-locale";

describe("displayDate", () => {
  afterEach(() => setUiLocale("en-US"));

  it("follows the UI language, not the system", () => {
    const day = new Date(2026, 11, 5);
    expect(displayDate(day)).toBe("Dec 5, 2026");
    setUiLocale("de");
    expect(displayDate(day)).toBe("5. Dez. 2026");
  });
});
