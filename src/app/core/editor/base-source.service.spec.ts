// @vitest-environment jsdom
import "@angular/compiler";
import { TestBed } from "@angular/core/testing";
import { BrowserTestingModule, platformBrowserTesting } from "@angular/platform-browser/testing";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn() }));
vi.mock("@tauri-apps/plugin-dialog", () => ({ open: vi.fn() }));

import { invoke } from "@tauri-apps/api/core";

import { BaseSourceService } from "./base-source.service";
import { SAVE_IDLE_MS } from "./editor-core";
import { EditorService } from "./editor.service";

const invokeMock = vi.mocked(invoke);
const PATH = "/vault/Books.base";
const YAML = "views:\n  - type: table\n    name: All\n";

/** The file behind the commands; `replace_text_file` refuses like the core. */
function fakeDisk(text = YAML, utf8 = true) {
  const disk = { text, files: new Map<string, string>(), fail: null as string | null };
  invokeMock.mockImplementation(async (command: string, args?: unknown) => {
    const a = args as Record<string, string>;
    if (command === "is_utf8_file") return utf8;
    if (command === "read_text_file") return disk.text;
    if (command === "write_text_file") {
      disk.files.set(a["path"]!, a["content"]!);
      return undefined;
    }
    if (command === "replace_text_file") {
      if (disk.fail) throw disk.fail;
      if (disk.text !== a["expected"])
        throw `${PATH}: the note changed on disk; nothing was written`;
      disk.text = a["content"]!;
    }
    return undefined;
  });
  return disk;
}

const writes = () => invokeMock.mock.calls.filter(([c]) => c === "replace_text_file");

function setup() {
  TestBed.resetTestingModule();
  TestBed.configureTestingModule({ providers: [BaseSourceService, EditorService] });
  return { source: TestBed.inject(BaseSourceService), editor: TestBed.inject(EditorService) };
}

describe("BaseSourceService", () => {
  beforeAll(() => {
    TestBed.initTestEnvironment(BrowserTestingModule, platformBrowserTesting());
  });
  beforeEach(() => invokeMock.mockReset());
  afterEach(() => vi.useRealTimers());

  it("shows the YAML of the file and switches back to the view", async () => {
    fakeDisk();
    const { source } = setup();
    await source.showSource(PATH);
    expect(source.editing()).toBe(true);
    expect(source.text()).toBe(YAML);
    expect(source.path()).toBe(PATH);

    await source.toggle(PATH);
    expect(source.editing()).toBe(false);
    await source.toggle(PATH);
    expect(source.editing()).toBe(true);
  });

  it("writes the typed text after a pause, against the text it read, and marks the tab meanwhile", async () => {
    const disk = fakeDisk();
    const { source, editor } = setup();
    await source.showSource(PATH);
    vi.useFakeTimers();
    source.change(`${YAML}  - type: cards\n`);
    expect(editor.unsaved()).toBe(true);
    expect(writes()).toEqual([]);

    await vi.advanceTimersByTimeAsync(SAVE_IDLE_MS);
    expect(writes()[0]![1]).toEqual({
      path: PATH,
      expected: YAML,
      content: `${YAML}  - type: cards\n`,
    });
    expect(disk.text).toBe(`${YAML}  - type: cards\n`);
    expect(editor.unsaved()).toBe(false);
    expect(source.saved()).toBe(1);
  });

  it("writes invalid YAML as it was typed", async () => {
    const disk = fakeDisk();
    const { source } = setup();
    await source.showSource(PATH);
    source.change("views: [\n  : nope");
    await source.flush();
    expect(disk.text).toBe("views: [\n  : nope");
    expect(source.failure()).toBeNull();
  });

  it("writes before it shows the view", async () => {
    const disk = fakeDisk();
    const { source } = setup();
    await source.showSource(PATH);
    source.change("filters: x\n");
    await source.showView();
    expect(disk.text).toBe("filters: x\n");
    expect(source.editing()).toBe(false);
  });

  it("writes to the new path after the file was renamed (#969)", async () => {
    fakeDisk();
    const { source } = setup();
    await source.showSource(PATH);
    source.relocate("/vault/Reads.base");
    expect(source.path()).toBe("/vault/Reads.base");
    source.change("filters: x\n");
    await source.flush();
    expect(writes().map(([, a]) => (a as Record<string, string>)["path"])).toEqual([
      "/vault/Reads.base",
    ]);
  });

  it("never overwrites a change on disk: the write becomes a conflict and the text stays", async () => {
    const disk = fakeDisk();
    const { source, editor } = setup();
    await source.showSource(PATH);
    disk.text = "changed: elsewhere\n";
    source.change("mine: 1\n");
    await source.flush();

    expect(disk.text).toBe("changed: elsewhere\n");
    expect(source.conflict()).toBe("changed: elsewhere\n");
    expect(source.text()).toBe("mine: 1\n");
    expect(source.dirty()).toBe(true);
    expect(editor.unsaved()).toBe(true);
    // Held: no further write while the conflict is open.
    await source.flush();
    expect(disk.text).toBe("changed: elsewhere\n");

    await source.keepMine();
    expect(disk.text).toBe("mine: 1\n");
    expect(source.conflict()).toBeNull();
    expect(editor.unsaved()).toBe(false);
  });

  it("reload takes the version on disk and drops the typed text", async () => {
    const disk = fakeDisk();
    const { source, editor } = setup();
    await source.showSource(PATH);
    source.change("mine: 1\n");
    disk.text = "theirs: 2\n";
    await source.checkDisk();
    expect(source.conflict()).toBe("theirs: 2\n");

    source.reload();
    expect(source.text()).toBe("theirs: 2\n");
    expect(source.conflict()).toBeNull();
    expect(editor.unsaved()).toBe(false);
    await source.flush();
    expect(writes()).toEqual([]);
  });

  it("takes a change on disk into an editor without unsaved text, and ignores its own write", async () => {
    const disk = fakeDisk();
    const { source } = setup();
    await source.showSource(PATH);
    source.change("own: 1\n");
    await source.flush();
    await source.checkDisk();
    expect(source.text()).toBe("own: 1\n");
    expect(source.conflict()).toBeNull();

    disk.text = "theirs: 2\n";
    await source.checkDisk();
    expect(source.text()).toBe("theirs: 2\n");
    expect(source.conflict()).toBeNull();
    // The next write replaces the version it took.
    source.change("next: 3\n");
    await source.flush();
    expect(disk.text).toBe("next: 3\n");
  });

  it("shows and logs a failed write; the text stays and is written by the next flush", async () => {
    const disk = fakeDisk();
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const { source, editor } = setup();
    await source.showSource(PATH);
    disk.fail = `${PATH}: Permission denied`;
    source.change("mine: 1\n");
    await source.flush();

    expect(source.failure()).toBe(`Saving failed: ${PATH}: Permission denied`);
    expect(error).toHaveBeenCalledWith(`${PATH}: Saving failed: ${PATH}: Permission denied`);
    expect(source.text()).toBe("mine: 1\n");
    expect(source.conflict()).toBeNull();
    expect(editor.unsaved()).toBe(true);

    // Leaving the mode keeps the text that could not be written.
    await source.showView();
    await source.showSource(PATH);
    expect(source.text()).toBe("mine: 1\n");

    disk.fail = null;
    await source.flush();
    expect(disk.text).toBe("mine: 1\n");
    expect(source.failure()).toBeNull();
    error.mockRestore();
  });

  it("writes the typed text to a copy when the tab closes during a conflict", async () => {
    const disk = fakeDisk();
    const { source } = setup();
    await source.showSource(PATH);
    disk.text = "theirs: 2\n";
    source.change("mine: 1\n");
    await source.flush();
    expect(source.conflict()).not.toBeNull();

    const message = await source.settle();
    expect(disk.text).toBe("theirs: 2\n");
    const [[copy, text]] = [...disk.files];
    expect(copy).toMatch(/^\/vault\/Books \(unsaved copy .+\)\.base$/);
    expect(text).toBe("mine: 1\n");
    // The caller shows it where it outlives the tab.
    expect(message).toBe(`${PATH} changed on disk; your edits were saved to ${copy}`);
  });

  it("shows the disk after the copy of a conflict: no conflict, no hold, later edits are saved", async () => {
    const disk = fakeDisk();
    const { source, editor } = setup();
    await source.showSource(PATH);
    disk.text = "theirs: 2\n";
    source.change("mine: 1\n");
    await source.flush();
    expect(source.conflict()).not.toBeNull();

    // The tab is left and shown again.
    const message = await source.settle();
    await source.showSource(PATH);
    expect(source.conflict()).toBeNull();
    expect(source.text()).toBe("theirs: 2\n");
    expect(source.dirty()).toBe(false);
    expect(editor.unsaved()).toBe(false);
    expect(source.failure()).toBe(message);

    source.change("next: 3\n");
    await source.flush();
    expect(disk.text).toBe("next: 3\n");
    expect(source.failure()).toBeNull();
  });

  it("keep mine after the copy of a conflict writes nothing, as there is no conflict left", async () => {
    const disk = fakeDisk();
    const { source } = setup();
    await source.showSource(PATH);
    disk.text = "theirs: 2\n";
    source.change("mine: 1\n");
    await source.flush();
    await source.settle();

    await source.keepMine();
    expect(disk.text).toBe("theirs: 2\n");
    expect(writes()).toHaveLength(1);
  });

  it("writes the typed text when the tab closes", async () => {
    const disk = fakeDisk();
    const { source } = setup();
    await source.showSource(PATH);
    source.change("mine: 1\n");
    expect(await source.settle()).toBeNull();
    expect(disk.text).toBe("mine: 1\n");
  });

  it("tells and logs a write that fails as the tab closes", async () => {
    const disk = fakeDisk();
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const { source } = setup();
    await source.showSource(PATH);
    disk.fail = `${PATH}: Permission denied`;
    source.change("mine: 1\n");

    const message = await source.settle();
    expect(message).toBe(
      `Your edits of ${PATH} could not be saved: Saving failed: ${PATH}: Permission denied`,
    );
    expect(error).toHaveBeenCalledWith(`${PATH}: Saving failed: ${PATH}: Permission denied`);
    expect(disk.text).toBe(YAML);
    error.mockRestore();
  });

  it("waits for a write under way that turns into a conflict, and writes the copy", async () => {
    const disk = fakeDisk();
    const { source } = setup();
    await source.showSource(PATH);
    disk.text = "theirs: 2\n";
    source.change("mine: 1\n");
    // The write starts before the tab closes; the conflict is only known after it.
    const writing = source.flush();
    const message = await source.settle();
    await writing;

    // The copy holds the edits: the tab shows the disk again.
    expect(source.conflict()).toBeNull();
    expect(source.text()).toBe("theirs: 2\n");
    expect(disk.text).toBe("theirs: 2\n");
    const [[copy, text]] = [...disk.files];
    expect(text).toBe("mine: 1\n");
    expect(message).toBe(`${PATH} changed on disk; your edits were saved to ${copy}`);
  });

  it("keeps the CRLF line endings of the file", async () => {
    const disk = fakeDisk("a: 1\r\nb: 2\r\n");
    const { source } = setup();
    await source.showSource(PATH);
    expect(source.text()).toBe("a: 1\nb: 2\n");
    source.change("a: 1\nb: 3\n");
    await source.flush();
    expect(disk.text).toBe("a: 1\r\nb: 3\r\n");
  });

  it("refuses a file that is not valid UTF-8 and stays in the view", async () => {
    fakeDisk(YAML, false);
    const { source } = setup();
    await expect(source.showSource(PATH)).rejects.toThrow("not valid UTF-8");
    expect(source.editing()).toBe(false);
    expect(source.text()).toBeNull();
  });
});
