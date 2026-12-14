// @vitest-environment jsdom
import "@angular/compiler";
import { signal } from "@angular/core";
import { TestBed } from "@angular/core/testing";
import { BrowserTestingModule, platformBrowserTesting } from "@angular/platform-browser/testing";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const { isFile } = vi.hoisted(() => ({ isFile: vi.fn() }));
vi.mock("../../core/file/backend", () => ({ backend: { isFile } }));
vi.mock("@tauri-apps/api/core", () => ({ convertFileSrc: (p: string) => `asset://localhost${p}` }));

import { CURRENT_TAB, TabsService } from "../../core/tabs/tabs.service";
import { ImageViewComponent } from "./image-view.component";

describe("ImageViewComponent", () => {
  const image = signal<string | null>("/v/Inbox/Photo 1.jpg");
  const tab = { id: 7, image };
  const closeTab = vi.fn();

  beforeAll(() => TestBed.initTestEnvironment(BrowserTestingModule, platformBrowserTesting()));
  beforeEach(() => {
    window.matchMedia ??= (() => ({ matches: false, addEventListener: vi.fn() })) as never;
    image.set("/v/Inbox/Photo 1.jpg");
    isFile.mockReset().mockResolvedValue(true);
    closeTab.mockReset();
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      providers: [
        { provide: CURRENT_TAB, useValue: tab },
        { provide: TabsService, useValue: { panes: () => [{ id: 3, tabs: [tab] }], closeTab } },
      ],
    });
    TestBed.overrideComponent(ImageViewComponent, { set: { styleUrl: undefined } });
  });

  async function render() {
    const fixture = TestBed.createComponent(ImageViewComponent);
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
    return { fixture, el: fixture.nativeElement as HTMLElement };
  }

  it("shows the image of the tab through its asset URL", async () => {
    const { el } = await render();
    const img = el.querySelector("img")!;
    expect(img.getAttribute("src")).toBe("asset://localhost/v/Inbox/Photo 1.jpg");
    expect(img.alt).toBe("Photo 1.jpg");
    expect(el.querySelector("[role=alert]")).toBeNull();
  });

  it("says that the file is gone and closes the tab", async () => {
    isFile.mockResolvedValue(false);
    const { fixture, el } = await render();
    await vi.waitFor(() => {
      fixture.detectChanges();
      expect(el.querySelector("img")).toBeNull();
    });
    expect(el.querySelector("[role=alert]")?.textContent).toContain("This file was not found.");
    el.querySelector("button")!.click();
    expect(closeTab).toHaveBeenCalledWith(3, 7);
  });

  it("says that an image that is there cannot be shown, until the tab shows another", async () => {
    const { fixture, el } = await render();
    el.querySelector("img")!.dispatchEvent(new Event("error"));
    await vi.waitFor(() => {
      fixture.detectChanges();
      expect(el.textContent).toContain("This image cannot be shown.");
    });

    image.set("/v/Inbox/Photo 2.jpg");
    await fixture.whenStable();
    fixture.detectChanges();
    expect(el.querySelector("img")?.alt).toBe("Photo 2.jpg");
  });
});
