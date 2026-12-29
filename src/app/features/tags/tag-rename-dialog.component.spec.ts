// @vitest-environment jsdom
import "@angular/compiler";
import { signal } from "@angular/core";
import { TestBed } from "@angular/core/testing";
import { BrowserTestingModule, platformBrowserTesting } from "@angular/platform-browser/testing";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import type { GitStatus } from "../../core/file/backend";
import { GitService } from "../../core/git/git.service";
import { TagRenameService } from "../../core/tags/tag-rename.service";
import { findTag, tagTree } from "../../core/tags/tag-tree";
import { TagsService } from "../../core/tags/tags.service";
import { TagRenameDialogComponent } from "./tag-rename-dialog.component";

const TREE = tagTree([
  { tag: "Home", count: 1, total: 1 },
  { tag: "work", count: 1, total: 3 },
  { tag: "work/next", count: 2, total: 2 },
]);
const status = signal<Partial<GitStatus> | null>({});
const busy = signal(false);
const rename = vi.fn<(from: string, to: string) => Promise<string | null>>();

beforeAll(() => TestBed.initTestEnvironment(BrowserTestingModule, platformBrowserTesting()));

beforeEach(() => {
  document.body.replaceChildren();
  status.set({});
  busy.set(false);
  rename.mockReset().mockResolvedValue(null);
  TestBed.resetTestingModule();
  TestBed.configureTestingModule({
    providers: [
      { provide: GitService, useValue: { status } },
      { provide: TagRenameService, useValue: { busy, rename } },
      { provide: TagsService, useValue: { find: (tag: string) => findTag(TREE, tag) } },
    ],
  });
});

async function open(tag = "work") {
  TestBed.overrideComponent(TagRenameDialogComponent, { set: { styleUrl: undefined } });
  const fixture = TestBed.createComponent(TagRenameDialogComponent);
  fixture.componentRef.setInput("node", findTag(TREE, tag)!);
  const closed = vi.fn();
  fixture.componentInstance.closed.subscribe(closed);
  fixture.autoDetectChanges();
  await fixture.whenStable();
  const field = document.querySelector<HTMLInputElement>('input[name="tag"]')!;
  const type = async (text: string) => {
    field.value = text;
    field.dispatchEvent(new Event("input"));
    await fixture.whenStable();
  };
  const submit = async () => {
    document.querySelector<HTMLFormElement>("#tag-rename-form")!.requestSubmit();
    await fixture.whenStable();
  };
  const part = (selector: string) => document.querySelector(selector)?.textContent?.trim();
  /** What the field says it is described by when it is invalid. */
  const fault = () =>
    field.getAttribute("aria-invalid") === "true"
      ? document.getElementById(field.getAttribute("aria-describedby")!)?.textContent?.trim()
      : null;
  return { fixture, closed, field, type, submit, part, fault };
}

describe("TagRenameDialogComponent", () => {
  it("starts with the full tag selected and says what the rename reaches", async () => {
    const { field, part } = await open("work/next");
    expect(field.value).toBe("work/next");
    // jsdom has no layout, so the dialog finds no field to focus: e2e/tags.e2e.ts checks the focus.
    expect([field.selectionStart, field.selectionEnd]).toEqual([0, "work/next".length]);
    expect(part(".scope")).toBe(
      "“work/next” or a tag below it is in 2 notes. Nested tags are renamed with it.",
    );
    expect(part(".merge")).toBeUndefined();
    expect(part(".no-undo")).toBeUndefined();
  });

  it("counts one note", async () => {
    expect((await open("Home")).part(".scope")).toContain("is in 1 note.");
  });

  it.each([
    ["home", "Home"],
    ["#WORK/NEXT", "work/next"],
  ])("warns that %s merges with %s", async (typed, other) => {
    const { type, part } = await open();
    await type(typed);
    expect(part(".merge")).toContain(`“${other}” exists`);
    expect(part(".merge")).toContain("cannot take them apart");
  });

  it.each(["Work", "job"])("does not warn for %s", async (typed) => {
    const { type, part } = await open();
    await type(typed);
    expect(part(".merge")).toBeUndefined();
  });

  it("says in a vault without Git that there is no undo", async () => {
    status.set(null);
    expect((await open()).part(".no-undo")).toContain("cannot be undone");
  });

  it("renames to the typed name, without blanks around it and a #", async () => {
    const { type, submit, closed } = await open();
    await type(" #job ");
    await submit();
    expect(rename).toHaveBeenCalledExactlyOnceWith("work", "job");
    expect(closed).toHaveBeenCalled();
  });

  it("shows a fault at the field and does not rename; typing clears it", async () => {
    const { type, submit, fault, closed } = await open();
    await type("two words");
    await submit();
    expect(fault()).toBe("A tag has no spaces.");
    expect(rename).not.toHaveBeenCalled();
    expect(closed).not.toHaveBeenCalled();
    await type("two");
    expect(fault()).toBeNull();
  });

  it("shows a refusal of the core at the field and stays open", async () => {
    rename.mockResolvedValue("the core says no");
    const { type, submit, fault, closed } = await open();
    await type("job");
    await submit();
    expect(fault()).toBe("the core says no");
    expect(closed).not.toHaveBeenCalled();
  });

  it("closes without a rename when the name is the same", async () => {
    const { submit, closed } = await open();
    await submit();
    expect(rename).not.toHaveBeenCalled();
    expect(closed).toHaveBeenCalled();
  });

  it("shows a running rename, starts no second one and stays open", async () => {
    const { fixture, type, submit, closed } = await open();
    await type("job");
    busy.set(true);
    await fixture.whenStable();
    expect(document.querySelector("button.rename")!.getAttribute("aria-busy")).toBe("true");
    await submit();
    document.querySelector<HTMLElement>("button.cancel")!.click();
    document
      .querySelector('[role="dialog"]')!
      .dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    await fixture.whenStable();
    expect(rename).not.toHaveBeenCalled();
    expect(closed).not.toHaveBeenCalled();
  });

  it("Cancel closes without a rename", async () => {
    const { closed } = await open();
    document.querySelector<HTMLElement>("button.cancel")!.click();
    expect(closed).toHaveBeenCalled();
    expect(rename).not.toHaveBeenCalled();
  });
});
