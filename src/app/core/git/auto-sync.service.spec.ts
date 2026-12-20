// @vitest-environment jsdom
import "@angular/compiler";
import { computed, signal } from "@angular/core";
import { TestBed } from "@angular/core/testing";
import { BrowserTestingModule, platformBrowserTesting } from "@angular/platform-browser/testing";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { SettingsService } from "../settings/settings.service";
import { TabsService } from "../tabs/tabs.service";
import { WorkspaceService } from "../workspace/workspace.service";
import { AUTO_SYNC_IDLE_MS } from "./auto-sync";
import { AutoSyncService } from "./auto-sync.service";
import { GitService, type SyncState } from "./git.service";

const IPHONE = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)";
const ANDROID =
  "Mozilla/5.0 (Linux; Android 14; Pixel 8 Build/UD1A.230803.041; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/120.0.0.0 Mobile Safari/537.36";
const LINUX = "Mozilla/5.0 (X11; Linux x86_64)";

describe("AutoSyncService", () => {
  const vaultRoot = signal<string | null>("/vault");
  const isRepo = signal(true);
  const syncState = signal<SyncState>({ phase: "idle", message: "" });
  const autoSync = signal(true);
  const onFocus = signal(true);
  const onQuit = signal(true);
  let calls: string[];
  let dirty: boolean;
  let finish: (() => void)[];
  let hold: boolean;
  let visibility: DocumentVisibilityState;
  let listeners: [string, EventListenerOrEventListenerObject, boolean | undefined][];

  const sync = vi.fn(async (_options: { auto?: boolean }) => {
    if (syncState().phase === "syncing") return;
    calls.push("sync");
    syncState.set({ phase: "syncing", message: "" });
    if (hold) await new Promise<void>((resolve) => finish.push(resolve));
    syncState.set({ phase: "done", message: "" });
  });

  const editor = {
    settling: Promise.resolve(),
    handle: {
      flush: async () => {
        await Promise.resolve();
        calls.push("save");
      },
      dirty: () => dirty,
    },
  };

  beforeAll(() => {
    TestBed.initTestEnvironment(BrowserTestingModule, platformBrowserTesting());
  });

  beforeEach(() => {
    vi.useFakeTimers();
    vaultRoot.set("/vault");
    isRepo.set(true);
    syncState.set({ phase: "idle", message: "" });
    autoSync.set(true);
    onFocus.set(true);
    onQuit.set(true);
    calls = [];
    dirty = false;
    finish = [];
    hold = false;
    visibility = "visible";
    sync.mockClear();
    vi.spyOn(document, "visibilityState", "get").mockImplementation(() => visibility);
    listeners = [];
    const add = document.addEventListener.bind(document);
    vi.spyOn(document, "addEventListener").mockImplementation(
      (type: string, listener: EventListenerOrEventListenerObject, options?: unknown) => {
        listeners.push([type, listener, options as boolean | undefined]);
        add(type, listener, options as boolean | undefined);
      },
    );
  });

  afterEach(() => {
    for (const [type, listener, capture] of listeners)
      document.removeEventListener(type, listener, capture);
    TestBed.resetTestingModule();
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  /** Creates the service on `userAgent` and lets the sync of the opening vault pass. */
  async function start(userAgent: string): Promise<void> {
    vi.spyOn(navigator, "userAgent", "get").mockReturnValue(userAgent);
    TestBed.configureTestingModule({
      providers: [
        {
          provide: GitService,
          useValue: {
            sync,
            syncState,
            available: computed(() => vaultRoot() !== null && isRepo()),
          },
        },
        {
          provide: SettingsService,
          useValue: {
            autoSync,
            autoSyncOnFocus: onFocus,
            autoSyncOnQuit: onQuit,
            autoSyncMinutes: signal(60),
          },
        },
        { provide: TabsService, useValue: { panes: signal([{ tabs: [{ editor }] }]) } },
        { provide: WorkspaceService, useValue: { vaultRoot } },
      ],
    });
    TestBed.inject(AutoSyncService);
    await settle();
  }

  async function settle(ms = 0): Promise<void> {
    TestBed.tick();
    await vi.advanceTimersByTimeAsync(ms);
  }

  async function show(state: DocumentVisibilityState): Promise<void> {
    visibility = state;
    document.dispatchEvent(new Event("visibilitychange"));
    await settle();
  }

  function reset(): void {
    calls = [];
    sync.mockClear();
  }

  it("syncs on iOS when a vault opens, and again for another vault", async () => {
    isRepo.set(false);
    await start(IPHONE);
    expect(sync).not.toHaveBeenCalled();
    isRepo.set(true);
    await settle();
    expect(sync).toHaveBeenCalledExactlyOnceWith({ auto: true });
    vaultRoot.set("/other");
    await settle();
    expect(sync).toHaveBeenCalledTimes(2);
  });

  it("syncs on Android when a vault opens and when the app becomes visible", async () => {
    isRepo.set(false);
    await start(ANDROID);
    expect(sync).not.toHaveBeenCalled();
    isRepo.set(true);
    await settle();
    expect(sync).toHaveBeenCalledExactlyOnceWith({ auto: true });
    reset();
    await show("visible");
    await settle(AUTO_SYNC_IDLE_MS);
    expect(sync).toHaveBeenCalledExactlyOnceWith({ auto: true });
  });

  it("requests a sync through the scheduler on visible: it waits for idle", async () => {
    await start(IPHONE);
    reset();
    document.dispatchEvent(new Event("pointerdown"));
    await show("visible");
    expect(sync).not.toHaveBeenCalled();
    await settle(AUTO_SYNC_IDLE_MS);
    expect(sync).toHaveBeenCalledExactlyOnceWith({ auto: true });
  });

  it("saves the open note on hidden and then syncs at once", async () => {
    await start(IPHONE);
    reset();
    document.dispatchEvent(new Event("pointerdown"));
    await show("hidden");
    expect(calls).toEqual(["save", "sync"]);
    expect(sync).toHaveBeenCalledExactlyOnceWith({ auto: true });
  });

  it("starts no sync on hidden while the note is not saved", async () => {
    await start(IPHONE);
    reset();
    dirty = true;
    await show("hidden");
    expect(calls).toEqual(["save"]);
  });

  it("saves the open note on hidden but syncs nothing with automatic sync off", async () => {
    autoSync.set(false);
    await start(IPHONE);
    await show("visible");
    await show("hidden");
    await settle(AUTO_SYNC_IDLE_MS);
    expect(sync).not.toHaveBeenCalled();
    expect(calls).toEqual(["save"]);
  });

  it("follows the settings for the open and for the background", async () => {
    onFocus.set(false);
    await start(IPHONE);
    await show("visible");
    expect(sync).not.toHaveBeenCalled();
    onQuit.set(false);
    await show("hidden");
    expect(sync).not.toHaveBeenCalled();
  });

  it("saves the open note on hidden with sync on quit off", async () => {
    onQuit.set(false);
    await start(ANDROID);
    reset();
    dirty = true;
    await show("hidden");
    expect(calls).toEqual(["save"]);
    expect(sync).not.toHaveBeenCalled();
  });

  it("saves the open note on hidden in a vault without Git", async () => {
    isRepo.set(false);
    await start(IPHONE);
    await show("hidden");
    expect(calls).toEqual(["save"]);
    expect(sync).not.toHaveBeenCalled();
  });

  it("starts no second sync in parallel: the follow-ups run one after the other", async () => {
    await start(IPHONE);
    reset();
    hold = true;
    await show("hidden");
    await show("visible");
    await show("hidden");
    await show("visible");
    await settle(1000);
    expect(sync).toHaveBeenCalledTimes(1);
    // The waiting requests share one run; the last visible is the scheduler's follow-up.
    for (const expected of [2, 3]) {
      finish.shift()?.();
      await settle(1000);
      expect(sync).toHaveBeenCalledTimes(expected);
    }
    finish.shift()?.();
    await settle(1000);
    expect(sync).toHaveBeenCalledTimes(3);
  });

  it("takes up a cut-off sync at the next open", async () => {
    await start(IPHONE);
    reset();
    hold = true;
    await show("hidden");
    await show("visible");
    expect(calls.filter((c) => c === "sync")).toHaveLength(1);
    hold = false;
    finish.shift()?.();
    await settle(200);
    expect(calls.filter((c) => c === "sync")).toHaveLength(2);
  });

  it("starts no sync on a visibility change or an open vault on the desktop", async () => {
    await start(LINUX);
    await show("hidden");
    await show("visible");
    await settle(AUTO_SYNC_IDLE_MS);
    expect(sync).not.toHaveBeenCalled();
    expect(calls).toEqual([]);
  });
});
