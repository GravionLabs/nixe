// @vitest-environment jsdom
import "@angular/compiler";
import { signal } from "@angular/core";
import { TestBed } from "@angular/core/testing";
import { BrowserTestingModule, platformBrowserTesting } from "@angular/platform-browser/testing";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import shared from "../../../../src-tauri/tests/fixtures/periodic-notes.json";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));

import { EditorService } from "../editor/editor.service";
import { backend } from "../file/backend";
import { DocumentService } from "../file/document.service";
import { SettingsService } from "../settings/settings.service";
import { WorkspaceService } from "../workspace/workspace.service";
import { DailyService } from "./daily.service";

describe("DailyService", () => {
  const vaultFiles = signal<string[] | null>([]);
  const docPath = signal<string | null>(null);
  const setting = { dailyFolder: signal(""), dailyFormat: signal(""), dailyTemplate: signal("") };
  const open = vi.fn();
  const reloadTree = vi.fn();
  const now = new Date(2026, 2, 2, 9, 30);
  let daily: DailyService;

  beforeAll(() => {
    TestBed.initTestEnvironment(BrowserTestingModule, platformBrowserTesting());
  });

  beforeEach(() => {
    vi.restoreAllMocks();
    open.mockReset();
    reloadTree.mockReset();
    vaultFiles.set([]);
    docPath.set(null);
    setting.dailyFolder.set("");
    setting.dailyFormat.set("");
    setting.dailyTemplate.set("");
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      providers: [
        {
          provide: WorkspaceService,
          useValue: { vaultRoot: signal("/v"), vaultFiles, reloadTree },
        },
        { provide: DocumentService, useValue: { path: docPath, open } },
        { provide: EditorService, useValue: { handle: null } },
        { provide: SettingsService, useValue: setting },
      ],
    });
    daily = TestBed.inject(DailyService);
    vi.spyOn(backend, "dailyNotesConfig").mockResolvedValue({
      folder: null,
      format: null,
      template: null,
    });
  });

  it("takes each key from daily-notes.json, else from the settings", async () => {
    setting.dailyFolder.set("Settings folder");
    setting.dailyFormat.set("YYYY");
    setting.dailyTemplate.set("T/Settings");
    vi.spyOn(backend, "dailyNotesConfig").mockResolvedValue({
      folder: "Journal",
      format: null,
      template: "T/Vault",
    });
    expect(await daily.config()).toEqual({
      folder: "Journal",
      format: "YYYY",
      template: "T/Vault",
      locale: "en",
    });
  });

  it("names and fills the note in the language of the vault", async () => {
    vi.spyOn(backend, "vaultLayout").mockResolvedValue({
      language: "de",
      folders: {},
      files: {},
      inboxConvert: true,
    });
    vi.spyOn(backend, "dailyNotesConfig").mockResolvedValue({
      folder: null,
      format: "gggg-[W]ww",
      template: "T/Week",
    });
    vi.spyOn(backend, "isFile").mockResolvedValue(false);
    vi.spyOn(backend, "readTextFile").mockResolvedValue("{{date:LL}}");
    vi.spyOn(backend, "createDir").mockResolvedValue();
    vi.spyOn(backend, "createFile").mockResolvedValue();
    const write = vi.spyOn(backend, "writeTextFile").mockResolvedValue();
    await daily.openToday(new Date(2027, 0, 1));
    expect(write).toHaveBeenCalledWith("/v/2026-W53.md", "1. Januar 2027");
  });

  it("uses the settings when the vault has no daily-notes.json", async () => {
    vi.spyOn(backend, "dailyNotesConfig").mockRejectedValue("x");
    setting.dailyFolder.set("/Days/");
    expect(await daily.config()).toEqual({
      folder: "Days",
      format: "",
      template: "",
      locale: "en",
    });
  });

  it("opens today's note when it exists", async () => {
    vi.spyOn(backend, "isFile").mockResolvedValue(true);
    const create = vi.spyOn(backend, "createFile");
    await daily.openToday(now);
    expect(create).not.toHaveBeenCalled();
    expect(open).toHaveBeenCalledWith("/v/2026-03-02.md");
  });

  it("creates a missing note from the template in a nested folder", async () => {
    vi.spyOn(backend, "dailyNotesConfig").mockResolvedValue({
      folder: "Journal",
      format: "YYYY/MM/YYYY-MM-DD",
      template: "Templates/Daily",
    });
    vi.spyOn(backend, "isFile").mockResolvedValue(false);
    const read = vi
      .spyOn(backend, "readTextFile")
      .mockResolvedValue("# {{title}}\n{{date:dddd}}\n");
    const dir = vi.spyOn(backend, "createDir").mockResolvedValue();
    const file = vi.spyOn(backend, "createFile").mockResolvedValue();
    const write = vi.spyOn(backend, "writeTextFile").mockResolvedValue();
    await daily.openToday(now);
    expect(read).toHaveBeenCalledWith("/v/Templates/Daily.md");
    expect(dir).toHaveBeenCalledWith("/v/Journal/2026/03");
    expect(file).toHaveBeenCalledWith("/v/Journal/2026/03/2026-03-02.md");
    expect(write).toHaveBeenCalledWith(
      "/v/Journal/2026/03/2026-03-02.md",
      "# 2026-03-02\nMonday\n",
    );
    expect(reloadTree).toHaveBeenCalled();
    expect(open).toHaveBeenCalledWith("/v/Journal/2026/03/2026-03-02.md");
  });

  it("creates an empty note without a template and fails on a missing template", async () => {
    vi.spyOn(backend, "isFile").mockResolvedValue(false);
    vi.spyOn(backend, "createDir").mockResolvedValue();
    vi.spyOn(backend, "createFile").mockResolvedValue();
    const write = vi.spyOn(backend, "writeTextFile").mockResolvedValue();
    await daily.openToday(now);
    expect(write).not.toHaveBeenCalled();

    setting.dailyTemplate.set("Nope");
    vi.spyOn(backend, "readTextFile").mockRejectedValue("missing");
    await expect(daily.openToday(now)).rejects.toThrow(/template not found: Nope\.md/);
  });

  it("goes to the previous and the next daily note of the open one", async () => {
    vaultFiles.set(["2026-02-27.md", "2026-03-02.md", "2026-03-05.md", "Note.md"]);
    docPath.set("/v/2026-03-02.md");
    await daily.previous(now);
    expect(open).toHaveBeenLastCalledWith("/v/2026-02-27.md");
    await daily.next(now);
    expect(open).toHaveBeenLastCalledWith("/v/2026-03-05.md");
  });

  it("starts from today when the open note is no daily note, and says when there is none", async () => {
    vaultFiles.set(["2026-02-27.md", "2026-03-02.md"]);
    docPath.set("/v/Note.md");
    await daily.previous(now);
    expect(open).toHaveBeenLastCalledWith("/v/2026-02-27.md");
    await expect(daily.next(now)).rejects.toThrow(/No next daily note/);
  });

  describe("the note of this week and month", () => {
    const calls: string[] = [];
    const writes: [string, string][] = [];
    const files = new Map<string, string>();
    let config: { folder: string | null; format: string; template: string | null };
    let language: string;

    beforeEach(() => {
      calls.length = writes.length = 0;
      files.clear();
      files.set("/v/Template.md", shared.template);
      config = { folder: null, format: "gggg-[W]ww", template: "Template" };
      language = "en";
      vi.spyOn(backend, "periodicNotesConfig").mockImplementation(async () => config);
      vi.spyOn(backend, "vaultLayout").mockImplementation(
        async () => ({ language }) as Awaited<ReturnType<typeof backend.vaultLayout>>,
      );
      vi.spyOn(backend, "isFile").mockImplementation(async (path) => files.has(path));
      vi.spyOn(backend, "readTextFile").mockImplementation(async (path) => {
        const text = files.get(path);
        if (text === undefined) throw new Error("missing");
        return text;
      });
      vi.spyOn(backend, "createDir").mockResolvedValue();
      vi.spyOn(backend, "createFile").mockImplementation(async (path) => {
        files.set(path, "");
      });
      vi.spyOn(backend, "writeTextFile").mockImplementation(async (path, text) => {
        writes.push([path, text]);
        files.set(path, text);
      });
      open.mockImplementation(async (path: string) => void calls.push(`open ${path}`));
    });

    // The cases `periodic.rs` runs too.
    it.each(shared.notes)("builds the note the command line builds: %o", async (entry) => {
      language = entry.language;
      config.format = entry.format;
      await daily.openPeriod(entry.period as "week" | "month", new Date(entry.now));
      expect(writes).toEqual([[`/v/${entry.path}`, entry.text]]);
      expect(calls).toEqual([`open /v/${entry.path}`]);
    });

    it("opens an existing note without changing it", async () => {
      await daily.openPeriod("week", now);
      writes.length = 0;
      await daily.openPeriod("week", now);
      expect(writes).toEqual([]);
      expect(open).toHaveBeenCalledTimes(2);
    });

    it("creates the folder and an empty note without a template", async () => {
      config = { folder: "J", format: "YYYY-MM", template: null };
      await daily.openPeriod("month", now);
      expect(backend.createDir).toHaveBeenCalledWith("/v/J");
      expect(backend.createFile).toHaveBeenCalledWith("/v/J/2026-03.md");
      expect(writes).toEqual([]);
      expect(reloadTree).toHaveBeenCalledOnce();
    });

    it("takes a changed configuration at the next call", async () => {
      config = { folder: null, format: "YYYY-MM", template: null };
      await daily.openPeriod("month", now);
      config = { folder: "M", format: "YYYY-MM", template: null };
      await daily.openPeriod("month", now);
      expect(calls).toEqual(["open /v/2026-03.md", "open /v/M/2026-03.md"]);
    });

    it("writes the open note before the other one opens", async () => {
      TestBed.inject(EditorService).handle = {
        flush: async () => void calls.push("flush"),
      } as unknown as EditorService["handle"];
      config.template = null;
      await daily.openPeriod("month", now);
      expect(calls).toEqual(["flush", "open /v/2026-W10.md"]);
      TestBed.inject(EditorService).handle = null;
    });

    it.each([
      ["week", "Weekly note template not found: Nope.md"],
      ["month", "Monthly note template not found: Nope.md"],
    ] as const)(
      "names a missing template of the %s and creates no note",
      async (period, message) => {
        config.template = "Nope";
        await expect(daily.openPeriod(period, now)).rejects.toThrow(message);
        expect(backend.createFile).not.toHaveBeenCalled();
        expect(open).not.toHaveBeenCalled();
      },
    );

    it("says to open a vault", async () => {
      TestBed.inject(WorkspaceService).vaultRoot = signal(null) as never;
      await expect(daily.openPeriod("week", now)).rejects.toThrow("Open a vault");
      expect(backend.periodicNotesConfig).not.toHaveBeenCalled();
    });
  });

  describe("from the open note", () => {
    const created: string[] = [];
    let periodic: Record<"week" | "month", { folder: string; format: string; template: string }>;

    beforeEach(() => {
      created.length = 0;
      periodic = {
        week: { folder: "W", format: "gggg-[W]ww", template: "T/Week" },
        month: { folder: "M", format: "YYYY-MM", template: "" },
      };
      vi.spyOn(backend, "periodicNotesConfig").mockImplementation(async (p) => periodic[p]);
      vi.spyOn(backend, "isFile").mockResolvedValue(false);
      vi.spyOn(backend, "readTextFile").mockResolvedValue("{{title}} {{date}} {{time}}");
      vi.spyOn(backend, "createDir").mockResolvedValue();
      vi.spyOn(backend, "createFile").mockImplementation(async (path) => void created.push(path));
      vi.spyOn(backend, "writeTextFile").mockResolvedValue();
    });

    it("creates the week of a daily note from its template and opens it", async () => {
      docPath.set("/v/2027-01-01.md");
      await daily.openWeekOfNote(now);
      expect(created).toEqual(["/v/W/2027-W01.md"]);
      expect(backend.writeTextFile).toHaveBeenCalledWith(
        "/v/W/2027-W01.md",
        "2027-W01 2026-12-27 09:30",
      );
      expect(open).toHaveBeenCalledWith("/v/W/2027-W01.md");
    });

    it("opens an existing note without creating it", async () => {
      vi.spyOn(backend, "isFile").mockResolvedValue(true);
      docPath.set("/v/2027-01-01.md");
      await daily.openWeekOfNote(now);
      expect(created).toEqual([]);
      expect(open).toHaveBeenCalledWith("/v/W/2027-W01.md");
    });

    it.each([
      ["/v/2027-01-01.md", "/v/M/2027-01.md"],
      // The first day of this week is 27 December 2026.
      ["/v/W/2027-W01.md", "/v/M/2026-12.md"],
    ])("opens the month of %s", async (path, expected) => {
      docPath.set(path);
      await daily.openMonthOfNote(now);
      expect(created).toEqual([expected]);
      expect(open).toHaveBeenCalledWith(expected);
    });

    it.each([null, "/v/Note.md", "/other/2027-01-01.md", "/v/M/2027-01.md"])(
      "changes nothing on %s and says which note it needs",
      async (path) => {
        docPath.set(path);
        await expect(daily.openWeekOfNote(now)).rejects.toThrow("This command needs a daily note.");
        await expect(daily.openMonthOfNote(now)).rejects.toThrow(
          "This command needs a daily or weekly note.",
        );
        expect(created).toEqual([]);
        expect(open).not.toHaveBeenCalled();
      },
    );

    it("opens no week of a weekly note", async () => {
      docPath.set("/v/W/2027-W01.md");
      await expect(daily.openWeekOfNote(now)).rejects.toThrow("This command needs a daily note.");
      expect(open).not.toHaveBeenCalled();
    });

    it("goes to the weekly and monthly notes before and after the open one", async () => {
      vaultFiles.set(["W/2026-W50.md", "2026-12-30.md", "W/2027-W01.md", "W/2027-W03.md"]);
      docPath.set("/v/W/2027-W01.md");
      await daily.previous(now);
      expect(open).toHaveBeenLastCalledWith("/v/W/2026-W50.md");
      await daily.next(now);
      expect(open).toHaveBeenLastCalledWith("/v/W/2027-W03.md");
      vaultFiles.set(["M/2026-10.md", "2026-12-30.md", "M/2027-01.md", "M/2027-04.md"]);
      docPath.set("/v/M/2027-01.md");
      await daily.previous(now);
      expect(open).toHaveBeenLastCalledWith("/v/M/2026-10.md");
      await daily.next(now);
      expect(open).toHaveBeenLastCalledWith("/v/M/2027-04.md");
    });

    it.each([
      ["/v/2026-03-02.md", "daily"],
      ["/v/W/2026-W10.md", "weekly"],
      ["/v/M/2026-03.md", "monthly"],
    ])("names the kind when there is no note before or after %s", async (path, kind) => {
      docPath.set(path);
      await expect(daily.previous(now)).rejects.toThrow(`No previous ${kind} note.`);
      await expect(daily.next(now)).rejects.toThrow(`No next ${kind} note.`);
    });

    it("keeps the other kinds when a format or a configuration cannot be read", async () => {
      periodic.week.format = "[Week]";
      vi.mocked(backend.periodicNotesConfig).mockImplementation(async (p) => {
        if (p === "month") throw new Error("broken");
        return periodic[p];
      });
      vaultFiles.set(["2026-02-27.md", "W/Week.md"]);
      for (const path of ["/v/2026-03-02.md", "/v/W/Week.md", "/v/M/2026-03.md"]) {
        docPath.set(path);
        await daily.previous(now);
        expect(open).toHaveBeenLastCalledWith("/v/2026-02-27.md");
      }
    });
  });
});
