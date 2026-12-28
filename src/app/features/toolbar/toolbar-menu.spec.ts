// @vitest-environment jsdom
import "@angular/compiler";
import { TestBed } from "@angular/core/testing";
import { BrowserTestingModule, platformBrowserTesting } from "@angular/platform-browser/testing";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";

import { provideCommandStubs } from "../../core/commands/app-commands.testing";
import { fileCommands } from "../../core/commands/file.commands";
import { noteCommands } from "../../core/commands/note.commands";
import { windowCommands } from "../../core/commands/window.commands";
import { TOOLBAR_MENU } from "./toolbar-commands";

describe("TOOLBAR_MENU", () => {
  beforeAll(() => TestBed.initTestEnvironment(BrowserTestingModule, platformBrowserTesting()));

  beforeEach(() => {
    TestBed.resetTestingModule();
    provideCommandStubs();
  });

  it("names only commands with an icon", () => {
    const own = [fileCommands, noteCommands, windowCommands].flatMap((set) =>
      TestBed.runInInjectionContext(set),
    );
    const byId = new Map(own.map((c) => [c.id, c]));
    // Registered by the shell and the terminal service.
    const elsewhere = ["note-history", "toggle-terminal"];
    const ids = TOOLBAR_MENU.flat().filter((id) => !elsewhere.includes(id));
    expect(ids.filter((id) => !byId.get(id)?.icon)).toEqual([]);
  });
});
