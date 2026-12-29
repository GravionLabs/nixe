import { describe, expect, it, vi } from "vitest";

import { undoToast } from "./undo-toast";

const notice = { text: "Done", undo: true, error: false };

describe("undoToast", () => {
  it("offers Undo for a while: that of the notice, else the general one", () => {
    const [own, general] = [vi.fn(), vi.fn()];
    const toast = undoToast(notice, general)!;
    expect(toast).toMatchObject({ severity: "info", summary: "Done", life: 8000 });
    expect(toast.action).toMatchObject({ label: "Undo" });
    toast.action!.run();
    expect(general).toHaveBeenCalledOnce();
    undoToast({ ...notice, run: own }, general)!.action!.run();
    expect(own).toHaveBeenCalledOnce();
    expect(general).toHaveBeenCalledOnce();
  });

  it("keeps a sticky notice until it is closed, with Undo only when there is one", () => {
    const sticky = undoToast({ ...notice, sticky: true }, vi.fn())!;
    expect(sticky).toMatchObject({ severity: "warn", sticky: true, action: { label: "Undo" } });
    expect(sticky).not.toHaveProperty("life");
    const plain = undoToast({ ...notice, undo: false, sticky: true }, vi.fn())!;
    expect(plain.sticky).toBe(true);
    expect(plain.action).toBeUndefined();
  });

  it.each([
    { ...notice, undo: false },
    { ...notice, error: true },
  ])("leaves %j to the other messages", (other) => {
    expect(undoToast(other, vi.fn())).toBeNull();
  });
});
