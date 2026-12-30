// @vitest-environment jsdom
import "@angular/compiler";
import { readFileSync } from "node:fs";
import { TestBed } from "@angular/core/testing";
import { HxGroupedGroup, HxGroupedIcon, HxGroupedList, HxGroupedRow } from "@gravionlabs/helix-app";
import { HxDrawer, HxFileUpload, HxListRow } from "@gravionlabs/helix-ui";
import { afterEach, describe, expect, it, vi } from "vitest";

const { saveToInbox, scanDocument } = vi.hoisted(() => ({
  saveToInbox: vi.fn(),
  scanDocument: vi.fn(),
}));
vi.mock("../../core/file/backend", () => ({ backend: { saveToInbox, scanDocument } }));
vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn() }));

import { PhotoInboxService } from "../../core/editor/photo-inbox.service";
import { MobileDrawerService } from "../../core/shell/mobile-drawer.service";
import { WorkspaceService } from "../../core/workspace/workspace.service";
import { PhotoInboxComponent } from "./photo-inbox.component";

function render() {
  const reloadTree = vi.fn().mockResolvedValue(undefined);
  TestBed.resetTestingModule();
  TestBed.configureTestingModule({
    providers: [{ provide: WorkspaceService, useValue: { reloadTree } }],
  });
  TestBed.overrideComponent(PhotoInboxComponent, {
    set: {
      imports: [
        HxDrawer,
        HxFileUpload,
        HxGroupedGroup,
        HxGroupedIcon,
        HxGroupedList,
        HxGroupedRow,
        HxListRow,
      ],
      styleUrl: undefined,
      templateUrl: undefined,
      template: readFileSync("src/app/features/photo-inbox/photo-inbox.component.html", "utf8"),
    },
  });
  const fixture = TestBed.createComponent(PhotoInboxComponent);
  fixture.detectChanges();
  const el = fixture.nativeElement as HTMLElement;
  const input = el.querySelector<HTMLInputElement>("input[type=file]")!;
  const warned = vi.fn();
  const failed = vi.fn();
  fixture.componentInstance.warned.subscribe(warned);
  fixture.componentInstance.failed.subscribe(failed);
  /** A choice in the system picker: the input of the upload component changes. */
  const pick = (names: string[]) => {
    const files = names.map((name) => {
      const file = new File([name], name, { type: "image/jpeg" });
      file.arrayBuffer = () => Promise.resolve(new TextEncoder().encode(name).buffer);
      return file;
    });
    Object.defineProperty(input, "files", { value: files, configurable: true });
    input.dispatchEvent(new Event("change"));
  };
  /** A choice of files of the given types. */
  const pickTyped = (files: [name: string, type: string][]) => {
    const list = files.map(([name, type]) => {
      const file = new File([name], name, { type });
      file.arrayBuffer = () => Promise.resolve(new TextEncoder().encode(name).buffer);
      return file;
    });
    Object.defineProperty(input, "files", { value: list, configurable: true });
    input.dispatchEvent(new Event("change"));
  };
  return { fixture, input, pick, pickTyped, warned, failed, reloadTree };
}

describe("PhotoInboxComponent", () => {
  afterEach(() => vi.restoreAllMocks());

  it("opens the system picker for several photos, until it is destroyed", () => {
    const r = render();
    expect([r.input.accept, r.input.multiple]).toEqual(["image/*", true]);
    const opened = vi.spyOn(r.input, "click").mockImplementation(() => undefined);
    const service = TestBed.inject(PhotoInboxService);
    service.pick();
    expect(opened).toHaveBeenCalledOnce();
    r.fixture.destroy();
    service.pick();
    expect(opened).toHaveBeenCalledOnce();
  });

  const agents = {
    android: "Mozilla/5.0 (Linux; Android 16; Pixel 9) AppleWebKit/537.36 Chrome/133.0 Mobile",
    ios: "Mozilla/5.0 (iPhone; CPU iPhone OS 26_0 like Mac OS X) AppleWebKit/605.1.15",
  };

  /** The command on a device of the given user agent, with `clicks` the `capture` of each click. */
  function command(userAgent: string) {
    vi.spyOn(navigator, "userAgent", "get").mockReturnValue(userAgent);
    const r = render();
    const clicks: (string | null)[] = [];
    vi.spyOn(r.input, "click").mockImplementation(() => {
      clicks.push(r.input.getAttribute("capture"));
    });
    const service = TestBed.inject(PhotoInboxService);
    const drawer = TestBed.inject(MobileDrawerService);
    drawer.open();
    service.pick();
    r.fixture.detectChanges();
    const row = (name: string) => document.querySelector<HTMLButtonElement>(`button.${name}`);
    return { ...r, clicks, service, drawer, row };
  }

  it.each([
    ["take-photo", "Take photo", "environment"],
    ["choose-photos", "Choose photos", null],
  ])("asks first on Android: %s clicks the input with its capture", async (name, label, value) => {
    const r = command(agents.android);
    expect(r.clicks).toEqual([]);
    expect(r.drawer.visible()).toBe(false);
    expect(r.row(name)!.textContent!.trim()).toBe(label);
    r.row(name)!.click();
    expect(r.clicks).toEqual([value]);
    expect(r.input.hasAttribute("capture")).toBe(false);
    r.fixture.detectChanges();
    await vi.waitFor(() => expect(r.row(name)).toBeNull());
    expect(r.service.choosing()).toBe(false);
    r.fixture.destroy();
  });

  it("opens the picker at once on iOS", () => {
    const r = command(agents.ios);
    expect(r.clicks).toEqual([null]);
    expect(r.row("take-photo")).toBeNull();
    expect(r.service.choosing()).toBe(false);
    r.fixture.destroy();
  });

  it("forgets the choice when it is destroyed", () => {
    const r = command(agents.android);
    r.fixture.destroy();
    expect(r.service.choosing()).toBe(false);
    r.service.pick();
    expect(r.service.choosing()).toBe(false);
    expect(r.clicks).toEqual([]);
  });

  it("saves every picked photo into the inbox and says how many arrived", async () => {
    saveToInbox.mockReset().mockResolvedValue({ paths: ["Inbox/p.jpg"], warning: null });
    const r = render();
    const drawer = TestBed.inject(MobileDrawerService);
    drawer.open();
    r.pick(["IMG_1.jpg", "IMG_2.jpg"]);
    await vi.waitFor(() => expect(r.reloadTree).toHaveBeenCalled());
    expect(saveToInbox).toHaveBeenCalledTimes(2);
    for (const [name] of saveToInbox.mock.calls) expect(name).toMatch(/^Photo \d{14}\.jpg$/u);
    expect(saveToInbox.mock.calls[0]![1]).toEqual(
      Array.from(new TextEncoder().encode("IMG_1.jpg")),
    );
    expect(r.warned).toHaveBeenCalledWith("2 photos saved to the inbox");
    expect(r.failed).not.toHaveBeenCalled();
    expect(drawer.visible()).toBe(false);
  });

  it("names a photo the picker rejects and saves the others", async () => {
    saveToInbox.mockReset().mockResolvedValue({ paths: ["Inbox/p.jpg"], warning: null });
    const r = render();
    r.pickTyped([
      ["IMG_1.heic", ""],
      ["IMG_2.jpg", "image/jpeg"],
    ]);
    await vi.waitFor(() => expect(r.reloadTree).toHaveBeenCalled());
    expect(r.failed.mock.calls).toEqual([
      ["IMG_1.heic was not saved: it is not recognized as an image."],
    ]);
    expect(saveToInbox).toHaveBeenCalledOnce();
  });

  it("names a rejected photo also when no other one was picked", () => {
    saveToInbox.mockReset();
    const r = render();
    r.pickTyped([["clip.mov", "video/quicktime"]]);
    expect(r.failed).toHaveBeenCalledWith(
      "clip.mov was not saved: it is not recognized as an image.",
    );
    expect(saveToInbox).not.toHaveBeenCalled();
  });

  it("names a photo that was kept as it is, and counts it", async () => {
    saveToInbox.mockReset().mockResolvedValue({ paths: ["Inbox/p.jpg"], warning: "no decoder" });
    const r = render();
    r.pick(["IMG_1.jpg"]);
    await vi.waitFor(() => expect(r.reloadTree).toHaveBeenCalled());
    expect(r.failed).toHaveBeenCalledWith("p.jpg was not shrunk and is kept as it is: no decoder");
    expect(r.warned).toHaveBeenCalledWith("1 photo saved to the inbox");
  });

  it("saves the rest of a batch and names the photo that failed", async () => {
    saveToInbox
      .mockReset()
      .mockResolvedValueOnce({ paths: ["Inbox/p.jpg"], warning: null })
      .mockRejectedValueOnce(new Error("disk full"))
      .mockResolvedValueOnce({ paths: ["Inbox/q.jpg"], warning: null });
    const r = render();
    r.pick(["IMG_1.jpg", "IMG_2.jpg", "IMG_3.jpg"]);
    await vi.waitFor(() => expect(r.reloadTree).toHaveBeenCalled());
    expect(
      saveToInbox.mock.calls.map(([, bytes]) => new TextDecoder().decode(new Uint8Array(bytes))),
    ).toEqual(["IMG_1.jpg", "IMG_2.jpg", "IMG_3.jpg"]);
    expect(r.failed.mock.calls).toEqual([["IMG_2.jpg was not saved: disk full"]]);
    expect(r.warned).toHaveBeenCalledWith("2 photos saved to the inbox");
  });

  it("names every photo when none could be saved", async () => {
    saveToInbox.mockReset().mockRejectedValue(new Error("disk full"));
    const r = render();
    r.pick(["IMG_1.jpg", "IMG_2.jpg"]);
    await vi.waitFor(() => expect(r.failed).toHaveBeenCalledTimes(2));
    expect(r.failed.mock.calls).toEqual([
      ["IMG_1.jpg was not saved: disk full"],
      ["IMG_2.jpg was not saved: disk full"],
    ]);
    expect(r.warned).not.toHaveBeenCalled();
    expect(r.reloadTree).not.toHaveBeenCalled();
  });

  it("scans pages into the inbox and says how many arrived", async () => {
    scanDocument.mockReset().mockResolvedValue([
      { paths: ["Inbox/Scan 1 – Page 01.jpg"], warning: null },
      { paths: ["Inbox/Scan 1 – Page 02.jpg"], warning: null },
    ]);
    const r = render();
    const drawer = TestBed.inject(MobileDrawerService);
    drawer.open();
    TestBed.inject(PhotoInboxService).scan();
    await vi.waitFor(() => expect(r.reloadTree).toHaveBeenCalled());
    expect(scanDocument).toHaveBeenCalledOnce();
    expect(r.warned).toHaveBeenCalledWith("2 pages saved to the inbox");
    expect(r.failed).not.toHaveBeenCalled();
    expect(drawer.visible()).toBe(false);
  });

  it("says nothing when the scan is cancelled", async () => {
    scanDocument.mockReset().mockResolvedValue(null);
    const r = render();
    TestBed.inject(PhotoInboxService).scan();
    await vi.waitFor(() => expect(scanDocument).toHaveBeenCalledOnce());
    await Promise.resolve();
    expect(r.warned).not.toHaveBeenCalled();
    expect(r.failed).not.toHaveBeenCalled();
    expect(r.reloadTree).not.toHaveBeenCalled();
  });

  it("names a page that was kept as it is and says why a scan failed", async () => {
    scanDocument
      .mockReset()
      .mockResolvedValueOnce([{ paths: ["Inbox/Scan 1 – Page 01.png"], warning: "too big" }])
      .mockRejectedValueOnce(new Error("this device has no document camera"));
    const r = render();
    const service = TestBed.inject(PhotoInboxService);
    service.scan();
    await vi.waitFor(() => expect(r.warned).toHaveBeenCalledWith("1 page saved to the inbox"));
    expect(r.failed).toHaveBeenCalledWith(
      "Scan 1 – Page 01.png was not shrunk and is kept as it is: too big",
    );
    service.scan();
    await vi.waitFor(() =>
      expect(r.failed).toHaveBeenLastCalledWith(
        "The scan was not saved: this device has no document camera",
      ),
    );
  });

  it("starts no scan once it is destroyed", () => {
    scanDocument.mockReset();
    const r = render();
    r.fixture.destroy();
    TestBed.inject(PhotoInboxService).scan();
    expect(scanDocument).not.toHaveBeenCalled();
  });
});
