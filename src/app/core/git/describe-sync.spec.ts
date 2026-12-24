import "@angular/compiler";
import { describe, expect, it, vi } from "vitest";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn() }));
vi.mock("@tauri-apps/plugin-dialog", () => ({ open: vi.fn() }));

import { describeSync } from "./git.service";

describe("describeSync", () => {
  it("names the files of Git LFS that were left out", () => {
    const report = { committed: false, pulled: true, pushed: true, conflicts: [] };
    const text = describeSync({ ...report, leftOut: ["pic.png", "x/y.png"] });
    expect(text).toContain("not saved, commit with Git (Git LFS): pic.png, x/y.png");
    expect(describeSync({ ...report, leftOut: [] })).toBe("Synced (received, sent)");
  });

  it("names the notes that kept both versions", () => {
    const report = { committed: false, pulled: true, pushed: true, conflicts: ["a.md"] };
    expect(describeSync(report)).toBe(
      "Synced (received, sent); 1 note changed on both sides, both versions kept",
    );
    expect(describeSync({ ...report, conflicts: ["a.md", "b.md"] })).toContain("2 notes changed");
    expect(describeSync({ ...report, conflicts: [] })).toBe("Synced (received, sent)");
  });

  it("tells what an interrupted earlier sync had left broken and was repaired first", () => {
    const report = { committed: false, pulled: true, pushed: true, conflicts: [] };
    expect(describeSync({ ...report, repaired: ["interrupted-rebase"] })).toBe(
      "Synced (received, sent); repaired first: the interrupted last sync was cleaned up",
    );
    expect(
      describeSync({
        ...report,
        repaired: ["interrupted-rebase", "detached-head"],
        conflicts: ["a.md"],
      }),
    ).toBe(
      "Synced (received, sent); repaired first: the interrupted last sync was cleaned up; the versions on no branch were put back on the branch; 1 note changed on both sides, both versions kept",
    );
    expect(describeSync({ ...report, repaired: [] })).toBe("Synced (received, sent)");
  });
});
