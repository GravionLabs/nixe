// @vitest-environment jsdom
import "@angular/compiler";
import { signal } from "@angular/core";
import { TestBed } from "@angular/core/testing";
import { BrowserTestingModule, platformBrowserTesting } from "@angular/platform-browser/testing";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const opener = new OpenerFake();

import { MarkdownService } from "../../core/markdown/markdown.service";
import { ScriptsService, type ScriptOutcome } from "../../core/scripts/scripts.service";
import { SettingsService } from "../../core/settings/settings.service";
import { TabsService } from "../../core/tabs/tabs.service";
import { WorkspaceService } from "../../core/workspace/workspace.service";
import { WorkspacesService } from "../../core/workspace/workspaces.service";
import { ScriptResultComponent } from "./script-result.component";
import { OpenerService } from "../../core/dialog/opener.service";
import { OpenerFake } from "../../../testing/dialog-fake";

const outcome = (over: Partial<ScriptOutcome> = {}): ScriptOutcome => ({
  name: "summarize",
  file: ".agents/scripts/summarize.md",
  status: "ok",
  reason: null,
  text: "## Summary\n\n[web](https://example.com) and [[Home]]",
  note: null,
  review: false,
  ...over,
});

describe("ScriptResultComponent", () => {
  const current = signal<ScriptOutcome | null>(null);
  const start = vi.fn();
  const dismiss = vi.fn();
  const openPreview = vi.fn(async () => {});
  const writeText = vi.fn(async () => {});

  beforeAll(() => TestBed.initTestEnvironment(BrowserTestingModule, platformBrowserTesting()));
  beforeEach(() => {
    vi.clearAllMocks();
    Object.assign(navigator, { clipboard: { writeText } });
  });

  async function render(value: ScriptOutcome | null) {
    current.set(value);
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      providers: [
        { provide: OpenerService, useValue: opener },
        { provide: ScriptsService, useValue: { outcome: current, start, dismiss } },
        {
          provide: MarkdownService,
          useValue: {
            render: () =>
              '<h2>Summary</h2><a href="https://example.com">web</a>' +
              '<a class="wikilink" data-target="Home">Home</a>',
          },
        },
        { provide: SettingsService, useValue: { math: signal(false) } },
        {
          provide: WorkspaceService,
          useValue: { vaultRoot: signal("/v"), vaultFiles: signal(["Home.md"]) },
        },
        { provide: TabsService, useValue: { openPreview } },
        { provide: WorkspacesService, useValue: { resolveLink: async () => undefined } },
      ],
    });
    TestBed.overrideComponent(ScriptResultComponent, { set: { styleUrl: undefined } });
    const fixture = TestBed.createComponent(ScriptResultComponent);
    fixture.autoDetectChanges();
    await fixture.whenStable();
    const el: HTMLElement = fixture.nativeElement;
    return { fixture, el, click: (s: string) => el.querySelector<HTMLElement>(s)!.click() };
  }

  it("renders the text of `show` as Markdown and copies it", async () => {
    const { fixture, el, click } = await render(outcome());
    const copied = vi.fn();
    fixture.componentInstance.copied.subscribe(copied);
    expect(el.querySelector("article h2")?.textContent).toBe("Summary");
    expect(el.querySelector("hx-message")).toBeNull();
    click("button.copy");
    await fixture.whenStable();
    expect(writeText).toHaveBeenCalledWith(outcome().text);
    expect(copied).toHaveBeenCalled();
  });

  it.each([
    ["error", "Error"],
    ["failed", "Failed"],
    ["timeout", "Timed out"],
    ["cancelled", "Stopped"],
    ["refused", "Refused"],
  ] as const)("shows the status %s and the reason", async (status, label) => {
    const { el } = await render(outcome({ status, reason: "because", text: "" }));
    const message = el.querySelector("hx-message")?.textContent;
    expect(message).toContain(label);
    expect(message).toContain(status);
    expect(message).toContain("because");
    expect(el.querySelector("button.copy")).toBeNull();
  });

  it("shows why an answer was not applied", async () => {
    const { el } = await render(outcome({ note: "The selected text changed during the run." }));
    expect(el.textContent).toContain("changed during the run");
  });

  it("offers the trust dialog again for missing grants, and closes", async () => {
    const { click } = await render(outcome({ status: "refused", review: true, text: "" }));
    click("button.review");
    expect(start).toHaveBeenCalledWith(".agents/scripts/summarize.md", { review: true });
    click("button.close");
    expect(dismiss).toHaveBeenCalled();
  });

  it("opens links outside the app window", async () => {
    const { el, fixture } = await render(outcome());
    const [web, note] = Array.from(el.querySelectorAll<HTMLElement>("article a"));
    const event = new MouseEvent("click", { bubbles: true, cancelable: true });
    web!.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(true);
    expect(opener.urls).toEqual(["https://example.com"]);
    note!.click();
    await fixture.whenStable();
    expect(openPreview).toHaveBeenCalledWith("/v/Home.md", { anchor: null });
  });

  it("says when there is no result", async () => {
    const { el } = await render(null);
    expect(el.textContent).toContain("No script result.");
  });
});
