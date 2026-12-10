import { describe, expect, it } from "vitest";

import { noteReference, vaultRelative } from "./note-reference";

describe("the reference of a note for an agent (#1362)", () => {
  it("is @path with a trailing space and no Enter", () => {
    expect(noteReference("Notes/Daily/2026-12-10.md")).toBe("@Notes/Daily/2026-12-10.md ");
    expect(noteReference("Ideen/Über_Äpfel-1.md")).toBe("@Ideen/Über_Äpfel-1.md ");
  });

  it("is quoted when the path has a character the agents split on", () => {
    expect(noteReference("Folder/My note.md")).toBe('@"Folder/My note.md" ');
    expect(noteReference("a\tb.md")).toBe('@"a\tb.md" ');
    for (const c of ["'", "`", "$", "&", "(", "#", ",", ";", "!"])
      expect(noteReference(`x${c}y.md`), c).toBe(`@"x${c}y.md" `);
    expect(noteReference('say "hi".md')).toBe('@"say \\"hi\\".md" ');
  });

  it("is relative to the vault root, with slashes", () => {
    expect(vaultRelative("/v", "/v/Notes/a.md")).toBe("Notes/a.md");
    expect(vaultRelative("/v/", "/v/a.md")).toBe("a.md");
    expect(vaultRelative("C:\\Vault", "C:\\Vault\\Notes\\a.md")).toBe("Notes/a.md");
    expect(vaultRelative("/v", "/vault/a.md")).toBeNull();
    expect(vaultRelative("/v", "/v/")).toBeNull();
    expect(vaultRelative(null, "/v/a.md")).toBeNull();
    expect(vaultRelative("/v", null)).toBeNull();
  });
});
