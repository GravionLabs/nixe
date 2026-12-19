// @vitest-environment jsdom
// A task toggled in the reading view of a tab whose note changed on disk while it was hidden
// (#1594): the toggle writes over the new text, so the external change stays.
import "@angular/compiler";
import { TestBed } from "@angular/core/testing";
import { BrowserTestingModule, platformBrowserTesting } from "@angular/platform-browser/testing";
import { beforeAll, beforeEach, expect, it, vi } from "vitest";

const { invoke } = vi.hoisted(() => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/api/core", () => ({ invoke }));
vi.mock("@tauri-apps/plugin-dialog", () => ({ open: vi.fn() }));

import type { DocumentService } from "../../core/file/document.service";
import { ACTIVE_TAB_PROVIDERS, TabsService } from "../../core/tabs/tabs.service";
import { ViewerComponent } from "./viewer.component";

let disk: string;

beforeAll(() => {
  TestBed.initTestEnvironment(BrowserTestingModule, platformBrowserTesting());
});

beforeEach(() => {
  disk = "- [ ] one\n- [ ] two";
  invoke.mockReset();
  invoke.mockImplementation(async (cmd: string, args: { path: string; content?: string }) => {
    if (cmd === "read_text_file") return args.path === "/v/a.md" ? disk : "# B";
    if (cmd === "write_text_file") disk = args.content!;
    if (cmd === "find_wiki_root") return "/v";
    if (cmd === "path_exists") return true;
    return undefined;
  });
  TestBed.resetTestingModule();
  TestBed.configureTestingModule({ providers: [...ACTIVE_TAB_PROVIDERS] });
});

/** Checks the task box of the 0-based source line `line` in the reading view of the note `doc`. */
async function check(doc: DocumentService, line: number): Promise<void> {
  const item = document.createElement("li");
  item.dataset["line"] = String(line);
  const box = document.createElement("input");
  box.type = "checkbox";
  box.checked = true; // the browser has flipped it already
  item.append(box);
  const self = Object.create(ViewerComponent.prototype) as {
    toggleTask(event: Event, box: HTMLInputElement): Promise<void>;
  };
  Object.assign(self, { doc, toggledText: null, notify: { emit: vi.fn() } });
  await self.toggleTask(new Event("click"), box);
}

it("keeps the external change when a task is toggled after the tab is shown again", async () => {
  const tabs = TestBed.inject(TabsService);
  const first = tabs.activeTab();
  await first.doc.open("/v/a.md");
  await tabs.openInNewTab("/v/b.md");
  disk = "- [ ] one\n- [ ] two\n- [ ] added elsewhere";
  await tabs.onVaultChanged("/v", [{ path: "a.md", kind: "modify" }]);
  tabs.activate(tabs.panes()[0].id, first.id);

  await check(first.doc, 1);

  expect(disk).toBe("- [ ] one\n- [x] two\n- [ ] added elsewhere");
});
