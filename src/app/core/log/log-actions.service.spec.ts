// @vitest-environment jsdom
import "@angular/compiler";
import { TestBed } from "@angular/core/testing";
import { BrowserTestingModule, platformBrowserTesting } from "@angular/platform-browser/testing";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const { invoke } = vi.hoisted(() => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/api/core", () => ({ invoke }));
vi.mock("@tauri-apps/plugin-dialog", () => ({ open: vi.fn() }));

import { ACTIVE_TAB_PROVIDERS, TabsService } from "../tabs/tabs.service";
import { LogActionsService, folderOf } from "./log-actions.service";

describe("LogActionsService", () => {
  let logs: LogActionsService;
  let tabs: TabsService;
  const writeText = vi.fn();

  beforeAll(() => TestBed.initTestEnvironment(BrowserTestingModule, platformBrowserTesting()));

  beforeEach(() => {
    window.matchMedia ??= (() => ({ matches: false, addEventListener: vi.fn() })) as never;
    invoke.mockReset();
    writeText.mockReset();
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({ providers: [...ACTIVE_TAB_PROVIDERS] });
    logs = TestBed.inject(LogActionsService);
    tabs = TestBed.inject(TabsService);
  });

  it("shows the log in a tab of its own, once", () => {
    logs.show();
    const tab = tabs.openView("log");
    expect(tab.view()).toBe("log");
    expect(tabs.panes().flatMap((p) => p.tabs.filter((t) => t.view() === "log"))).toHaveLength(1);
  });

  it("says one line in the singular", async () => {
    invoke.mockResolvedValue("only");
    await logs.copy();
    expect(tabs.notice()).toBe("Copied the last line of the log.");
  });

  it("copies the last 500 lines", async () => {
    invoke.mockResolvedValue("a\nb\nc");
    await logs.copy();
    expect(invoke).toHaveBeenCalledWith("log_read", { lines: 500 });
    expect(writeText).toHaveBeenCalledWith("a\nb\nc");
    expect(tabs.notice()).toBe("Copied the last 3 lines of the log.");
  });

  it("says so when there is nothing to copy or the copy fails", async () => {
    invoke.mockResolvedValueOnce("");
    await logs.copy();
    expect(writeText).not.toHaveBeenCalled();
    expect(tabs.notice()).toBe("The log is empty.");
    invoke.mockRejectedValueOnce("denied");
    await logs.copy();
    expect(tabs.notice()).toContain("Copy failed");
  });

  describe("share (#2014)", () => {
    const share = vi.fn();
    const give = (value: unknown) =>
      Object.defineProperty(navigator, "share", { value, configurable: true });

    beforeEach(() => {
      share.mockReset();
      give(share);
    });
    afterEach(() => void Reflect.deleteProperty(navigator, "share"));

    it("opens the share sheet with the last 500 lines and says nothing", async () => {
      invoke.mockResolvedValue("a\nb");
      await logs.share();
      expect(invoke).toHaveBeenCalledWith("log_read", { lines: 500 });
      expect(share).toHaveBeenCalledExactlyOnceWith({ text: "a\nb" });
      expect(writeText).not.toHaveBeenCalled();
      expect(tabs.notice()).toBeNull();
    });

    it("does nothing where there is no share function", async () => {
      give(undefined);
      await logs.share();
      expect(invoke).not.toHaveBeenCalled();
      expect(tabs.notice()).toBeNull();
    });

    it("opens no sheet for an empty log", async () => {
      invoke.mockResolvedValue("");
      await logs.share();
      expect(share).not.toHaveBeenCalled();
      expect(tabs.notice()).toBe("The log is empty.");
    });

    it("shows no message when the user closes the sheet", async () => {
      invoke.mockResolvedValue("a");
      share.mockRejectedValue(new DOMException("Share canceled", "AbortError"));
      await logs.share();
      expect(share).toHaveBeenCalledOnce();
      expect(tabs.notice()).toBeNull();
    });

    it("says why it failed", async () => {
      invoke.mockResolvedValue("a");
      share.mockRejectedValue(new DOMException("No gesture", "NotAllowedError"));
      await logs.share();
      expect(tabs.notice()).toMatch(/^Sharing failed: .*No gesture/);
      invoke.mockRejectedValue("unreadable");
      await logs.share();
      expect(tabs.notice()).toBe("Sharing failed: unreadable");
      expect(share).toHaveBeenCalledOnce();
    });

    it("opens one sheet at a time, and again after it closed", async () => {
      invoke.mockResolvedValue("a");
      await Promise.all([logs.share(), logs.share()]);
      expect(share).toHaveBeenCalledOnce();
      await logs.share();
      expect(share).toHaveBeenCalledTimes(2);
    });
  });

  it("reveals the log file in the file manager", async () => {
    invoke.mockResolvedValue("/logs/nixe.log");
    await logs.reveal();
    expect(invoke).toHaveBeenCalledWith("reveal_path", { path: "/logs/nixe.log" });
  });

  it("reads the log folder for the settings page", async () => {
    invoke.mockResolvedValue("/home/me/logs/nixe.log");
    await logs.loadFolder();
    expect(logs.folder()).toBe("/home/me/logs");
    invoke.mockRejectedValue("no tauri");
    await expect(logs.loadFolder()).resolves.toBeUndefined();
  });

  it("applies a level at once and survives a missing backend", async () => {
    invoke.mockResolvedValue("debug");
    await logs.setLevel("debug");
    expect(invoke).toHaveBeenCalledWith("log_set_level", { level: "debug" });
    invoke.mockRejectedValue("no tauri");
    await expect(logs.setLevel("warn")).resolves.toBeUndefined();
  });

  it("cuts the folder from a path of either kind", () => {
    expect(folderOf("/a/b/nixe.log")).toBe("/a/b");
    expect(folderOf("C:\\a\\logs\\nixe.log")).toBe("C:\\a\\logs");
    expect(folderOf("nixe.log")).toBe("nixe.log");
  });
});
