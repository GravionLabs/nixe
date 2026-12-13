import { describe, expect, it } from "vitest";

import { collectAttached, embedFor, pastedImageName, photoName } from "./attachment-core";

describe("pastedImageName", () => {
  it("uses the local time as YYYYMMDDHHmmss", () => {
    expect(pastedImageName(new Date(2026, 2, 6, 4, 5, 9))).toBe("Pasted image 20260306040509.png");
  });

  it("takes the extension of the image type and falls back to png", () => {
    const date = new Date(2026, 0, 1, 0, 0, 0);
    expect(pastedImageName(date, "image/jpeg")).toBe("Pasted image 20260101000000.jpg");
    expect(pastedImageName(date, "image/x-unknown")).toBe("Pasted image 20260101000000.png");
  });
});

describe("photoName", () => {
  it("uses the local time as YYYYMMDDHHmmss", () => {
    expect(photoName(new Date(2026, 2, 6, 4, 5, 9))).toBe("Photo 20260306040509.jpg");
  });
});

describe("embedFor", () => {
  it("embeds by name when the name is unique", () => {
    expect(embedFor("Assets/a.png", ["Assets/a.png", "n.md"])).toBe("![[a.png]]");
  });

  it("embeds by path when another file has the same name", () => {
    expect(embedFor("Assets/a.png", ["Assets/a.png", "Old/a.png"])).toBe("![[Assets/a.png]]");
  });
});

describe("collectAttached", () => {
  it("embeds every page of a converted scan in order (#949)", () => {
    const result = collectAttached([
      { paths: ["In/Scan – Page 01.jpg", "In/Scan – Page 02.jpg"], warning: null },
      { paths: ["In/photo.jpg"], warning: null },
    ]);
    expect(result).toEqual({
      paths: ["In/Scan – Page 01.jpg", "In/Scan – Page 02.jpg", "In/photo.jpg"],
      warnings: [],
    });
  });

  it("embeds the original of a failed conversion and says why (#949)", () => {
    const result = collectAttached([
      { paths: ["In/IMG_1.heic"], warning: "no HEIC decoder on this platform" },
    ]);
    expect(result.paths).toEqual(["In/IMG_1.heic"]);
    expect(result.warnings).toEqual([
      "IMG_1.heic was not shrunk and is kept as it is: no HEIC decoder on this platform",
    ]);
  });
});
