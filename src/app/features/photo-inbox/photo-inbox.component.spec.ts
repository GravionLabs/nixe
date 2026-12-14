// @vitest-environment jsdom
import "@angular/compiler";
import { readFileSync } from "node:fs";
import { TestBed } from "@angular/core/testing";
import { BrowserTestingModule, platformBrowserTesting } from "@angular/platform-browser/testing";
import { HxFileUpload } from "@gravionlabs/helix-ui";
import { beforeAll, describe, expect, it, vi } from "vitest";

const saveToInbox = vi.hoisted(() => vi.fn());
vi.mock("../../core/file/backend", () => ({ backend: { saveToInbox } }));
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
      imports: [HxFileUpload],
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
  beforeAll(() => {
    TestBed.initTestEnvironment(BrowserTestingModule, platformBrowserTesting());
  });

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

  it("reports a failed save and counts the photos that arrived", async () => {
    saveToInbox
      .mockReset()
      .mockResolvedValueOnce({ paths: ["Inbox/p.jpg"], warning: null })
      .mockRejectedValueOnce(new Error("disk full"));
    const r = render();
    r.pick(["IMG_1.jpg", "IMG_2.jpg", "IMG_3.jpg"]);
    await vi.waitFor(() => expect(r.reloadTree).toHaveBeenCalled());
    expect(r.failed).toHaveBeenCalledWith("Saving the photo failed: disk full");
    expect(r.warned).toHaveBeenCalledWith("1 photo saved to the inbox");
    expect(saveToInbox).toHaveBeenCalledTimes(2);
  });
});
