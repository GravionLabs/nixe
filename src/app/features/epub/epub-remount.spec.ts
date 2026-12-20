// @vitest-environment jsdom
import "@angular/compiler";
import { readFileSync } from "node:fs";
import { signal } from "@angular/core";
import { TestBed } from "@angular/core/testing";
import { BrowserTestingModule, platformBrowserTesting } from "@angular/platform-browser/testing";
import { beforeAll, describe, expect, it, vi } from "vitest";

const open = vi.hoisted(() => vi.fn());

// jsdom lays out nothing: the view is a stand-in that hands the book to the real paginator, which
// is what `foliate-view` does; the parser of the book is the real one.
vi.mock("foliate-js/view.js", async () => {
  customElements.define(
    "foliate-view",
    class extends HTMLElement {
      renderer = {};
      open = open;
      init = vi.fn();
      close = vi.fn();
    },
  );
  const define = customElements.define.bind(customElements);
  customElements.define = (name, ...rest) => {
    if (name !== "foliate-view") define(name, ...rest);
  };
  try {
    return await vi.importActual<typeof ViewModule>("foliate-js/view.js");
  } finally {
    customElements.define = define;
  }
});
vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn() }));
vi.mock("@tauri-apps/plugin-dialog", () => ({ open: vi.fn() }));

import type * as ViewModule from "foliate-js/view.js";
import { EpubService } from "../../core/epub/epub.service";
import { HighlightsNoteService } from "../../core/highlights/highlights-note.service";
import { HighlightsService } from "../../core/highlights/highlights.service";
import { SettingsService } from "../../core/settings/settings.service";
import { CURRENT_TAB, TabsService } from "../../core/tabs/tabs.service";
import { EpubComponent } from "./epub.component";

describe("EpubComponent remount", () => {
  beforeAll(() => {
    TestBed.initTestEnvironment(BrowserTestingModule, platformBrowserTesting());
  });

  it("leaves one transform listener on a book that is mounted again", async () => {
    vi.stubGlobal(
      "ResizeObserver",
      class {
        observe = vi.fn();
        unobserve = vi.fn();
        disconnect = vi.fn();
      },
    );
    vi.stubGlobal("matchMedia", () => ({ addEventListener: vi.fn() }));
    const { makeBook } = await import("foliate-js/view.js");
    await import("foliate-js/paginator.js");
    const file = new File([readFileSync("fixtures/books/sample.epub")], "sample.epub");
    const book = await makeBook(file);
    open.mockImplementation(async (opened: ViewModule.FoliateBook) => {
      const paginator = document.createElement("foliate-paginator");
      (paginator as unknown as { open(book: ViewModule.FoliateBook): void }).open(opened);
    });
    const tab = { epub: signal({ path: "/v/sample.epub", title: "Sample", book }) };
    TestBed.configureTestingModule({
      providers: [
        { provide: CURRENT_TAB, useValue: tab },
        { provide: TabsService, useValue: { activeTab: signal(null) } },
        {
          provide: SettingsService,
          useValue: {
            dark: signal(false),
            zoom: signal(100),
            epubTocWidth: signal(220),
            epubTocVisible: signal(true),
          },
        },
        {
          provide: EpubService,
          useValue: {
            flow: signal("paginated"),
            position: vi.fn().mockResolvedValue(null),
            flushPosition: vi.fn(),
            locate: () => null,
          },
        },
        { provide: HighlightsService, useValue: {} },
        { provide: HighlightsNoteService, useValue: {} },
      ],
    });
    TestBed.overrideComponent(EpubComponent, { set: { styleUrls: [] } });

    for (const mounts of [1, 2, 3]) {
      const fixture = TestBed.createComponent(EpubComponent);
      await vi.waitFor(() => {
        fixture.detectChanges();
        expect(open).toHaveBeenCalledTimes(mounts);
      });
      fixture.destroy();
    }

    // Every listener of the paginator writes `data` once: the count of writes is that of listeners.
    let writes = 0;
    const detail = {
      type: "text/css",
      set data(_css: unknown) {
        writes++;
      },
      get data(): unknown {
        return "";
      },
    };
    book.transformTarget!.dispatchEvent(new CustomEvent("data", { detail }));
    expect(writes).toBe(1);
    vi.unstubAllGlobals();
  });
});
