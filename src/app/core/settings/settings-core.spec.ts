import { describe, expect, it } from "vitest";

import {
  DEFAULT_SETTINGS,
  DEFAULT_UI_FONT_SIZE,
  UI_FONT_SIZE_MAX,
  UI_FONT_SIZE_MIN,
  loadSettings,
  sanitizeDensity,
  sanitizeSettings,
  sanitizeUiFontSize,
  serializeSettings,
  sanitizeScriptPins,
} from "./settings-core";
import { MAX_RECENT } from "../switcher/recent-notes";

describe("sanitizeSettings", () => {
  it("keeps the folder trigger settings, the runs per day clamped to 1 to 96 (#794)", () => {
    const read = (raw: object) => {
      const s = sanitizeSettings(raw);
      return [s.scriptTriggersEnabled, s.scriptTriggerRunsPerDay];
    };
    expect(read({})).toEqual([true, 24]);
    expect(read({ scriptTriggersEnabled: false, scriptTriggerRunsPerDay: 8 })).toEqual([false, 8]);
    expect(read({ scriptTriggerRunsPerDay: 0 })).toEqual([true, 1]);
    expect(read({ scriptTriggerRunsPerDay: 1000 })).toEqual([true, 96]);
    expect(read({ scriptTriggersEnabled: "no", scriptTriggerRunsPerDay: "5" })).toEqual([true, 24]);
  });

  it("gives defaults for anything that is not an object", () => {
    for (const raw of [null, undefined, 3, "x", [1]])
      expect(sanitizeSettings(raw)).toEqual(DEFAULT_SETTINGS);
  });

  it("keeps valid values and replaces wrong types, per key", () => {
    const s = sanitizeSettings({
      theme: "dark",
      math: "yes",
      zoom: 500,
      autoSyncMinutes: "x",
      healthExclude: ["a", 1, "b"],
      recentVaults: "nope",
      gitAuthorName: "Ada",
      lastFolder: 7,
      reviewBranchPrefix: 5,
    });
    expect(s.reviewBranchPrefix).toBe("claude/");
    expect(s.bookmarksInVault).toBe(false);
    expect(s.extractEmbed).toBe(false);
    expect(sanitizeSettings({ extractEmbed: true }).extractEmbed).toBe(true);
    expect(sanitizeSettings({ extractEmbed: 1 }).extractEmbed).toBe(false);
    expect(s.wrapCode).toBe(false);
    expect(sanitizeSettings({ wrapCode: true }).wrapCode).toBe(true);
    expect(sanitizeSettings({ wrapCode: "yes" }).wrapCode).toBe(false);
    expect(s.autoPair).toBe(true);
    expect(sanitizeSettings({ autoPair: false }).autoPair).toBe(false);
    expect(sanitizeSettings({ autoPair: "no" }).autoPair).toBe(true);
    expect(s.lineNumbers).toBe(false);
    expect(sanitizeSettings({ lineNumbers: true }).lineNumbers).toBe(true);
    expect(sanitizeSettings({ lineNumbers: "yes" }).lineNumbers).toBe(false);
    expect(s.previewTabs).toBe(true);
    expect(sanitizeSettings({ previewTabs: false }).previewTabs).toBe(false);
    expect(sanitizeSettings({ previewTabs: "no" }).previewTabs).toBe(true);
    expect(s.exportPageBreaks).toBe(true);
    expect(s.exportDark).toBe(false);
    expect(s.exportPageSize).toBe("A4");
    expect(sanitizeSettings({ exportPageBreaks: false }).exportPageBreaks).toBe(false);
    expect(sanitizeSettings({ exportPageBreaks: "no" }).exportPageBreaks).toBe(true);
    expect(sanitizeSettings({ exportDark: true }).exportDark).toBe(true);
    expect(sanitizeSettings({ exportPageSize: "legal" }).exportPageSize).toBe("Legal");
    expect(sanitizeSettings({ exportPageSize: "B7" }).exportPageSize).toBe("A4");
    expect(s.language).toBe("system");
    expect(sanitizeSettings({ language: "de" }).language).toBe("de");
    expect(sanitizeSettings({ language: "en" }).language).toBe("en");
    expect(sanitizeSettings({ language: "fr" }).language).toBe("system");
    expect(s.treeGitStatus).toBe(true);
    expect(sanitizeSettings({ treeGitStatus: false }).treeGitStatus).toBe(false);
    expect(sanitizeSettings({ treeGitStatus: "no" }).treeGitStatus).toBe(true);
    // The terminal is opt-in: only an explicit true turns anything on.
    expect(s.terminalEnabled).toBe(false);
    expect(s.terminalConfirmed).toBe(false);
    expect(s.terminalVisible).toBe(false);
    expect(s.terminalHeight).toBe(240);
    const t = sanitizeSettings({
      terminalEnabled: true,
      terminalConfirmed: true,
      terminalVisible: true,
      terminalHeight: 300,
    });
    expect([t.terminalEnabled, t.terminalConfirmed, t.terminalVisible, t.terminalHeight]).toEqual([
      true,
      true,
      true,
      300,
    ]);
    expect(sanitizeSettings({ terminalEnabled: "yes" }).terminalEnabled).toBe(false);
    expect(s.terminalMainAgent).toBe("claude");
    expect(sanitizeSettings({ terminalMainAgent: "copilot" }).terminalMainAgent).toBe("copilot");
    expect(sanitizeSettings({ terminalMainAgent: "bash" }).terminalMainAgent).toBe("claude");
    expect(s.terminalOpenWith).toBe("agent");
    expect(sanitizeSettings({ terminalOpenWith: "shell" }).terminalOpenWith).toBe("shell");
    expect(sanitizeSettings({ terminalOpenWith: "zsh" }).terminalOpenWith).toBe("agent");
    expect(s.skillAgent).toBe("claude");
    expect(sanitizeSettings({ skillAgent: "codex" }).skillAgent).toBe("codex");
    expect(sanitizeSettings({ skillAgent: "no way; rm" }).skillAgent).toBe("claude");
    expect(sanitizeSettings({ skillAgent: 3 }).skillAgent).toBe("claude");
    expect(s.logLevel).toBe("info");
    expect(sanitizeSettings({ logLevel: "debug" }).logLevel).toBe("debug");
    expect(sanitizeSettings({ logLevel: "trace" }).logLevel).toBe("info");
    expect(sanitizeSettings({ logLevel: 3 }).logLevel).toBe("info");
    expect(s.captureShortcut).toBe("");
    expect(s.captureTarget).toBe("daily");
    expect(
      sanitizeSettings({
        captureShortcut: " Alt+Space ",
        captureTarget: "inbox",
        captureInbox: "In",
      }),
    ).toMatchObject({ captureShortcut: "Alt+Space", captureTarget: "inbox", captureInbox: "In" });
    expect(sanitizeSettings({ captureTarget: "x", captureShortcut: 3 })).toMatchObject({
      captureTarget: "daily",
      captureShortcut: "",
    });
    expect(s.propertiesDisplay).toBe("hidden");
    expect(s.defaultView).toBe("live");
    expect(sanitizeSettings({ defaultView: "reading" }).defaultView).toBe("reading");
    expect(sanitizeSettings({ defaultView: "source" }).defaultView).toBe("source");
    expect(sanitizeSettings({ defaultView: "x" }).defaultView).toBe("live");
    // The former flag migrates; the new key wins.
    expect(sanitizeSettings({ sourceMode: true }).defaultView).toBe("source");
    expect(sanitizeSettings({ sourceMode: false }).defaultView).toBe("live");
    expect(sanitizeSettings({ sourceMode: true, defaultView: "reading" }).defaultView).toBe(
      "reading",
    );
    expect(sanitizeSettings({ propertiesDisplay: "visible" }).propertiesDisplay).toBe("visible");
    expect(sanitizeSettings({ propertiesDisplay: "folded" }).propertiesDisplay).toBe("folded");
    expect(sanitizeSettings({ propertiesDisplay: "hidden" }).propertiesDisplay).toBe("hidden");
    expect(sanitizeSettings({ propertiesDisplay: "x" }).propertiesDisplay).toBe("hidden");
    expect(s.treeSort).toBe("name-asc");
    expect(sanitizeSettings({ treeSort: "modified-desc" }).treeSort).toBe("modified-desc");
    expect(sanitizeSettings({ treeSort: "bogus" }).treeSort).toBe("name-asc");
    expect(s.appearanceTheme).toBe("");
    expect(s.snippets).toEqual([]);
    expect(s.accentColor).toBe("");
    const a = sanitizeSettings({
      appearanceTheme: "sepia",
      snippets: ["a", 1, "a"],
      accentColor: "#ABC",
      fontText: "Inter",
      fontMono: "a;b",
    });
    expect([a.appearanceTheme, a.snippets, a.accentColor, a.fontText, a.fontMono]).toEqual([
      "sepia",
      ["a"],
      "#aabbcc",
      "Inter",
      "",
    ]);
    expect(sanitizeSettings({ bookmarksInVault: true }).bookmarksInVault).toBe(true);
    expect(sanitizeSettings({ bookmarksInVault: "yes" }).bookmarksInVault).toBe(false);
    expect(sanitizeSettings({ reviewBranchPrefix: "agent/" }).reviewBranchPrefix).toBe("agent/");
    expect(s.theme).toBe("dark");
    expect(s.math).toBe(true);
    expect(s.zoom).toBe(300);
    expect(s.healthExclude).toEqual(["a", "b"]);
    expect(s.recentVaults).toEqual([]);
    expect(s.gitAuthorName).toBe("Ada");
    expect(s.lastFolder).toBeNull();
    expect(s.autoSyncMinutes).toBeGreaterThanOrEqual(1);
  });

  it("reads the recent notes per vault defensively (#1407)", () => {
    expect(sanitizeSettings({}).recentNotes).toEqual({});
    expect(sanitizeSettings({ recentNotes: ["a.md"] }).recentNotes).toEqual({});
    expect(
      sanitizeSettings({
        recentNotes: { "/v": ["a.md", 3, "", "a.md", "b.md"], "/w": "nope", "/x": [] },
      }).recentNotes,
    ).toEqual({ "/v": ["a.md", "b.md"] });
    const many = Array.from({ length: MAX_RECENT + 5 }, (_, i) => `${i}.md`);
    expect(sanitizeSettings({ recentNotes: { "/v": many } }).recentNotes["/v"]).toHaveLength(
      MAX_RECENT,
    );
  });

  it("reads the graph choices per vault field by field (#1476)", () => {
    expect(sanitizeSettings({}).graphChoices).toEqual({});
    expect(
      sanitizeSettings({
        graphChoices: {
          "/v": { local: true, depth: 9, filter: { query: "x", tag: "a" } },
          "/w": 1,
        },
      }).graphChoices,
    ).toEqual({ "/v": { local: true, filter: { tag: "a" } } });
  });

  it("round-trips through the file text", () => {
    const s = sanitizeSettings({
      theme: "light",
      sidebar: false,
      recentVaults: ["/v"],
      recentNotes: { "/v": ["a.md"] },
      graphChoices: { "/v": { filter: { hidden: ["Daily"] }, colorBy: "tag", depth: 2 } },
      dailyFormat: "YYYY",
    });
    expect(sanitizeSettings(JSON.parse(serializeSettings(s)))).toEqual(s);
  });
});

describe("loadSettings (migration from the localStorage SettingsService)", () => {
  const legacy = JSON.stringify({
    theme: "dark",
    lastFolder: "/vault",
    recentVaults: ["/vault"],
    zoom: 120,
  });

  it("takes the settings file when there is one, ignoring the old entry", () => {
    const r = loadSettings(JSON.stringify({ theme: "light" }), legacy);
    expect(r.source).toBe("file");
    expect(r.settings.theme).toBe("light");
    expect(r.settings.lastFolder).toBeNull();
  });

  it("migrates the old entry when there is no file", () => {
    const r = loadSettings(null, legacy);
    expect(r.source).toBe("legacy");
    expect(r.settings).toMatchObject({
      theme: "dark",
      lastFolder: "/vault",
      recentVaults: ["/vault"],
      zoom: 120,
    });
    expect(r.settings.math).toBe(true);
  });

  it("migrates an old entry written by an older version (missing keys get defaults)", () => {
    const r = loadSettings(null, JSON.stringify({ theme: "dark" }));
    expect(r.settings).toEqual({ ...DEFAULT_SETTINGS, theme: "dark" });
  });

  it("falls back to the old entry when the file is damaged", () => {
    expect(loadSettings("{broken", legacy).source).toBe("legacy");
    expect(loadSettings("[]", legacy).source).toBe("legacy");
  });

  it("uses the defaults when there is nothing", () => {
    expect(loadSettings(null, null)).toEqual({
      settings: DEFAULT_SETTINGS,
      source: "defaults",
      damaged: false,
    });
    expect(loadSettings("x", "y").source).toBe("defaults");
    expect(loadSettings("{broken", legacy).damaged).toBe(true);
    expect(loadSettings(null, legacy).damaged).toBe(false);
  });
});

describe("textSize setting", () => {
  it("is 14 for a settings file without the key", () => {
    expect(sanitizeSettings({}).textSize).toBe(14);
    expect(sanitizeSettings({ zoom: 120 }).textSize).toBe(14);
  });

  it("is kept within 10 to 24 px", () => {
    expect(sanitizeSettings({ textSize: 18 }).textSize).toBe(18);
    expect(sanitizeSettings({ textSize: 2 }).textSize).toBe(10);
    expect(sanitizeSettings({ textSize: 99 }).textSize).toBe(24);
    expect(sanitizeSettings({ textSize: "big" }).textSize).toBe(14);
  });
});

describe("limitReadingWidth setting", () => {
  it("is on by default and keeps an off", () => {
    expect(sanitizeSettings({}).limitReadingWidth).toBe(true);
    expect(sanitizeSettings({ limitReadingWidth: "no" }).limitReadingWidth).toBe(true);
    expect(sanitizeSettings({ limitReadingWidth: false }).limitReadingWidth).toBe(false);
  });
});

describe("shortcuts setting", () => {
  it("defaults to none and keeps only string overrides", () => {
    expect(sanitizeSettings(null).shortcuts).toEqual({});
    expect(sanitizeSettings({ shortcuts: { a: "Mod+K", b: 1, c: "" } }).shortcuts).toEqual({
      a: "Mod+K",
      c: "",
    });
    expect(sanitizeSettings({ shortcuts: "Mod+K" }).shortcuts).toEqual({});
  });
});

describe("table of contents settings", () => {
  it("defaults to a shown table of 220px and keeps stored values within the limits", () => {
    expect(sanitizeSettings({})).toMatchObject({ epubTocWidth: 220, epubTocVisible: true });
    expect(sanitizeSettings({ epubTocWidth: 300, epubTocVisible: false })).toMatchObject({
      epubTocWidth: 300,
      epubTocVisible: false,
    });
    expect(sanitizeSettings({ epubTocWidth: 5000 }).epubTocWidth).toBe(480);
    expect(sanitizeSettings({}).linksNavWidth).toBe(220);
    expect(sanitizeSettings({ linksNavWidth: 5 }).linksNavWidth).toBe(140);
    expect(sanitizeSettings({}).linksStatus).toBe("unread");
    expect(sanitizeSettings({ linksStatus: "all" }).linksStatus).toBe("all");
    expect(sanitizeSettings({ linksStatus: "bogus" }).linksStatus).toBe("unread");
  });
});

describe("UI font and density settings (#728)", () => {
  it("round-trip through serializeSettings and loadSettings", () => {
    const settings = {
      ...DEFAULT_SETTINGS,
      uiFontFamily: "Inter, sans-serif",
      uiFontSize: 16,
      density: "compact" as const,
    };
    const loaded = loadSettings(serializeSettings(settings), null);
    expect(loaded.source).toBe("file");
    expect(loaded.settings.uiFontFamily).toBe("Inter, sans-serif");
    expect(loaded.settings.uiFontSize).toBe(16);
    expect(loaded.settings.density).toBe("compact");
  });

  it("load with the defaults from a settings file without them", () => {
    const { settings } = loadSettings(JSON.stringify({ theme: "dark", zoom: 120 }), null);
    expect(settings.uiFontFamily).toBe("");
    expect(settings.uiFontSize).toBe(DEFAULT_UI_FONT_SIZE);
    expect(settings.density).toBeNull();
    expect(DEFAULT_UI_FONT_SIZE).toBe(14);
  });

  it("sanitize the font family like the other font settings", () => {
    expect(sanitizeSettings({ uiFontFamily: "  Inter  " }).uiFontFamily).toBe("Inter");
    expect(sanitizeSettings({ uiFontFamily: "a; color: red" }).uiFontFamily).toBe("");
    expect(sanitizeSettings({ uiFontFamily: "url(x)" }).uiFontFamily).toBe("");
    expect(sanitizeSettings({ uiFontFamily: "x".repeat(201) }).uiFontFamily).toBe("");
    expect(sanitizeSettings({ uiFontFamily: 5 }).uiFontFamily).toBe("");
  });

  it("clamp the font size to 10–24 and fall back to the default when it is invalid", () => {
    expect(sanitizeSettings({ uiFontSize: 4 }).uiFontSize).toBe(UI_FONT_SIZE_MIN);
    expect(sanitizeSettings({ uiFontSize: 40 }).uiFontSize).toBe(UI_FONT_SIZE_MAX);
    expect(sanitizeSettings({ uiFontSize: 15 }).uiFontSize).toBe(15);
    for (const invalid of ["16", null, Number.NaN, Infinity, 0, -3])
      expect(sanitizeSettings({ uiFontSize: invalid }).uiFontSize).toBe(DEFAULT_UI_FONT_SIZE);
    expect(sanitizeUiFontSize(12)).toBe(12);
  });

  it("turn an unknown density into null", () => {
    expect(sanitizeSettings({ density: "comfortable" }).density).toBe("comfortable");
    expect(sanitizeSettings({ density: "compact" }).density).toBe("compact");
    for (const unknown of ["dense", 1, true, null])
      expect(sanitizeSettings({ density: unknown }).density).toBeNull();
    expect(sanitizeDensity("roomy")).toBeNull();
  });
});

describe("sanitizeScriptPins", () => {
  it("keeps the lists of strings by vault and drops the rest", () => {
    expect(sanitizeScriptPins({ "/v": [".agents/scripts/a.md", 3], "/w": [], "/x": "a" })).toEqual({
      "/v": [".agents/scripts/a.md"],
    });
    expect(sanitizeScriptPins(["a"])).toEqual({});
    expect(sanitizeScriptPins(undefined)).toEqual({});
  });
});

describe("toolbar buttons (#1213)", () => {
  const read = (value: unknown) => sanitizeSettings({ toolbarCommands: value }).toolbarCommands;

  it("defaults to bookmark, new note and daily note, and terminal, in three groups (#1553)", () => {
    expect(sanitizeSettings({}).toolbarCommands).toEqual([
      "bookmark-note",
      "|",
      "new-note",
      "daily-note",
      "|",
      "toggle-terminal",
    ]);
    expect(read("new-note")).toEqual(DEFAULT_SETTINGS.toolbarCommands);
    expect(read(null)).toEqual(DEFAULT_SETTINGS.toolbarCommands);
  });

  it("keeps the order and unknown ids, counts a duplicate once and drops non-strings", () => {
    expect(read(["print", "plugin:gone", 3, "", null, "print", "new-note"])).toEqual([
      "print",
      "plugin:gone",
      "new-note",
    ]);
  });

  it("keeps every separator (#1553)", () => {
    expect(read(["|", "print", "|", "|", "print"])).toEqual(["|", "print", "|", "|"]);
  });

  it("gives the untouched old default the new one, and keeps a changed list (#1553)", () => {
    expect(read(["new-note", "daily-note", "bookmark-note", "toggle-terminal"])).toEqual(
      DEFAULT_SETTINGS.toolbarCommands,
    );
    expect(read(["new-note", "daily-note", "toggle-terminal", "bookmark-note"])).toEqual([
      "new-note",
      "daily-note",
      "toggle-terminal",
      "bookmark-note",
    ]);
  });

  it("keeps an empty list", () => {
    expect(read([])).toEqual([]);
  });
});
