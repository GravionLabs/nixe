import { ask, open, save } from "@tauri-apps/plugin-dialog";
import { openUrl } from "@tauri-apps/plugin-opener";
import { describe, expect, it, vi } from "vitest";

vi.mock("@tauri-apps/plugin-dialog", () => ({ ask: vi.fn(), open: vi.fn(), save: vi.fn() }));
vi.mock("@tauri-apps/plugin-opener", () => ({ openUrl: vi.fn() }));

import { DialogService } from "./dialog.service";
import { OpenerService } from "./opener.service";

describe("DialogService", () => {
  const dialog = new DialogService();

  it("passes each dialog and its answer through", async () => {
    vi.mocked(ask).mockResolvedValue(true);
    vi.mocked(open).mockResolvedValue("/in");
    vi.mocked(save).mockResolvedValue(null);

    expect(await dialog.ask("Sure?", { kind: "warning" })).toBe(true);
    expect(await dialog.open({ directory: true })).toBe("/in");
    expect(await dialog.save({ defaultPath: "a.md" })).toBeNull();

    expect(ask).toHaveBeenCalledWith("Sure?", { kind: "warning" });
    expect(open).toHaveBeenCalledWith({ directory: true });
    expect(save).toHaveBeenCalledWith({ defaultPath: "a.md" });
  });

  it("passes a failure on", async () => {
    vi.mocked(ask).mockRejectedValue("not allowed");
    await expect(dialog.ask("Sure?")).rejects.toBe("not allowed");
  });
});

describe("OpenerService", () => {
  it("opens the url", async () => {
    vi.mocked(openUrl).mockResolvedValue(undefined);
    await new OpenerService().openUrl("https://example.com");
    expect(openUrl).toHaveBeenCalledWith("https://example.com", undefined);
  });
});
