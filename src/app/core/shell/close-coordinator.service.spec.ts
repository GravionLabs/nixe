// @vitest-environment jsdom
import "@angular/compiler";
import { signal } from "@angular/core";
import { TestBed } from "@angular/core/testing";
import { BrowserTestingModule, platformBrowserTesting } from "@angular/platform-browser/testing";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * The window of `@tauri-apps/api` 2: every listener gets its own event and destroys the window
 * when it returns without `preventDefault`.
 */
const win = vi.hoisted(() => {
  const listeners: (() => Promise<void>)[] = [];
  const calls: string[] = [];
  const destroy = vi.fn(async () => {
    calls.push("destroy");
  });
  return {
    listeners,
    calls,
    destroy,
    onFocusChanged: async () => () => undefined,
    onCloseRequested: async (
      handler: (event: { preventDefault(): void; isPreventDefault(): boolean }) => unknown,
    ) => {
      listeners.push(async () => {
        let prevented = false;
        const event = {
          preventDefault: () => (prevented = true),
          isPreventDefault: () => prevented,
        };
        await handler(event);
        if (!event.isPreventDefault()) await destroy();
      });
      return () => undefined;
    },
    /** The user closes the window: every listener runs. */
    close: () => Promise.all(listeners.map((listener) => listener())),
  };
});
vi.mock("@tauri-apps/api/window", () => ({ getCurrentWindow: () => win }));
vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));

import { backend } from "../file/backend";
import { FoldStateService } from "../fold/fold-state.service";
import { AutoSyncService } from "../git/auto-sync.service";
import { GitService } from "../git/git.service";
import { SettingsService } from "../settings/settings.service";
import { TabsService } from "../tabs/tabs.service";
import { WorkspaceService } from "../workspace/workspace.service";
import {
  CloseCoordinatorService,
  FLUSH_TIMEOUT_MS,
  LAST_TIMEOUT_MS,
} from "./close-coordinator.service";

interface Gate {
  promise: Promise<void>;
  open: () => void;
}

/** A promise the test resolves. */
function gate(): Gate {
  let open!: () => void;
  const promise = new Promise<void>((resolve) => (open = resolve));
  return { promise, open };
}

/** Lets the pending promises run. */
const flush = () => vi.advanceTimersByTimeAsync(0);

describe("CloseCoordinatorService", () => {
  const onQuit = signal(true);
  let syncing: Gate;
  let warn: ReturnType<typeof vi.spyOn>;

  beforeAll(() => {
    TestBed.initTestEnvironment(BrowserTestingModule, platformBrowserTesting());
  });

  beforeEach(() => {
    vi.useFakeTimers();
    win.listeners.length = 0;
    win.calls.length = 0;
    win.destroy.mockClear();
    onQuit.set(true);
    syncing = gate();
    warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    TestBed.configureTestingModule({
      providers: [
        {
          provide: GitService,
          useValue: {
            sync: async () => {
              await syncing.promise;
              win.calls.push("sync");
            },
            syncState: signal({ phase: "idle", message: "" }),
            available: signal(true),
          },
        },
        {
          provide: SettingsService,
          useValue: {
            autoSync: signal(true),
            autoSyncOnFocus: signal(true),
            autoSyncOnQuit: onQuit,
            autoSyncMinutes: signal(60),
          },
        },
        { provide: TabsService, useValue: { panes: signal([]) } },
        { provide: WorkspaceService, useValue: { vaultRoot: signal("/vault") } },
      ],
    });
  });

  afterEach(() => {
    TestBed.resetTestingModule();
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  /** Starts the window listeners as the desktop app does; returns the coordinator. */
  async function start(): Promise<CloseCoordinatorService> {
    const close = TestBed.inject(CloseCoordinatorService);
    await TestBed.inject(AutoSyncService).listenWindow();
    await close.listen();
    return close;
  }

  /** An editor whose save lands when the test opens its gate. */
  function editor(close: CloseCoordinatorService, name: string): Gate & { unregister(): void } {
    const saved = gate();
    const unregister = close.register(async () => {
      await saved.promise;
      win.calls.push(name);
    });
    return { ...saved, unregister };
  }

  it("destroys the window once, after a late save and the sync on quit (#1596)", async () => {
    const close = await start();
    const save = editor(close, "save");

    const closed = win.close();
    await flush();
    expect(win.destroy).not.toHaveBeenCalled();
    save.open();
    await flush();
    expect(win.calls).toEqual(["save"]);
    syncing.open();
    await closed;

    expect(win.destroy).toHaveBeenCalledOnce();
    expect(win.calls).toEqual(["save", "sync", "destroy"]);
  });

  it("writes the folds before the sync on quit and the destroy", async () => {
    const written = gate();
    vi.spyOn(backend, "readFolds").mockResolvedValue(null);
    vi.spyOn(backend, "writeFolds").mockImplementation(async () => {
      await written.promise;
      win.calls.push("folds");
    });
    await start();
    TestBed.inject(FoldStateService).set("/vault/a.md", [3]);
    await flush();

    const closed = win.close();
    await flush();
    syncing.open();
    await flush();
    expect(win.calls).toEqual([]);
    written.open();
    await closed;

    expect(win.calls).toEqual(["folds", "sync", "destroy"]);
  });

  it("with two dirty editors, syncs and destroys only after both saves", async () => {
    const close = await start();
    const a = editor(close, "save a");
    const b = editor(close, "save b");
    syncing.open();

    const closed = win.close();
    b.open();
    await flush();
    expect(win.calls).toEqual(["save b"]);
    a.open();
    await closed;

    expect(win.calls).toEqual(["save b", "save a", "sync", "destroy"]);
  });

  it("destroys the window without a sync when sync on quit is off", async () => {
    onQuit.set(false);
    const close = await start();
    editor(close, "save").open();

    await win.close();

    expect(win.calls).toEqual(["save", "destroy"]);
  });

  it("does not wait for an editor that is gone", async () => {
    const close = await start();
    editor(close, "save").unregister();
    syncing.open();

    await win.close();

    expect(win.calls).toEqual(["sync", "destroy"]);
  });

  it("closes after a flush that rejects, and says so", async () => {
    const close = await start();
    close.register(() => Promise.reject(new Error("disk full")));
    editor(close, "save").open();
    syncing.open();

    await win.close();

    expect(win.calls).toEqual(["save", "sync", "destroy"]);
    expect(warn).toHaveBeenCalledWith("close: a step failed, closing", new Error("disk full"));
  });

  it("closes after a flush that never ends, at the timeout", async () => {
    onQuit.set(false);
    const close = await start();
    editor(close, "save");

    const closed = win.close();
    await vi.advanceTimersByTimeAsync(FLUSH_TIMEOUT_MS - 1);
    expect(win.destroy).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    await closed;

    expect(win.calls).toEqual(["destroy"]);
    expect(warn).toHaveBeenCalledWith(
      `close: a step took longer than ${FLUSH_TIMEOUT_MS} ms, closing`,
    );
  });

  it("closes after a last step that never ends, at its timeout", async () => {
    const close = TestBed.inject(CloseCoordinatorService);
    await close.listen();
    close.registerLast(() => gate().promise);

    const closed = win.close();
    await vi.advanceTimersByTimeAsync(LAST_TIMEOUT_MS - 1);
    expect(win.destroy).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    await closed;

    expect(win.destroy).toHaveBeenCalledOnce();
  });

  it("destroys once when the close is requested again while closing", async () => {
    const close = await start();
    const save = editor(close, "save");
    syncing.open();

    const first = win.close();
    await flush();
    const second = win.close();
    save.open();
    await Promise.all([first, second]);

    expect(win.destroy).toHaveBeenCalledOnce();
    expect(win.calls).toEqual(["save", "sync", "destroy"]);
  });
});
