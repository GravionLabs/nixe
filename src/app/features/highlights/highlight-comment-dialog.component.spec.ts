// @vitest-environment jsdom
import "@angular/compiler";
import { TestBed } from "@angular/core/testing";
import { BrowserTestingModule, platformBrowserTesting } from "@angular/platform-browser/testing";
import { beforeAll, describe, expect, it } from "vitest";

import { HighlightsService } from "../../core/highlights/highlights.service";
import { HighlightCommentDialogComponent } from "./highlight-comment-dialog.component";

beforeAll(() => TestBed.initTestEnvironment(BrowserTestingModule, platformBrowserTesting()));

describe("HighlightCommentDialogComponent", () => {
  async function open(comment = "") {
    document.body.innerHTML = "";
    TestBed.resetTestingModule();
    const service = new HighlightsService();
    TestBed.configureTestingModule({
      providers: [{ provide: HighlightsService, useValue: service }],
    });
    const answer = service.askComment("Edit highlight comment", comment);
    TestBed.overrideComponent(HighlightCommentDialogComponent, { set: { styleUrl: undefined } });
    const fixture = TestBed.createComponent(HighlightCommentDialogComponent);
    fixture.autoDetectChanges();
    await fixture.whenStable();
    const field = document.querySelector<HTMLTextAreaElement>("textarea.comment")!;
    return { service, answer, field, fixture };
  }

  const type = (field: HTMLTextAreaElement, value: string) => {
    field.value = value;
    field.dispatchEvent(new Event("input"));
  };

  it("shows the header and the comment to edit in a labelled field", async () => {
    const { field } = await open("old\ncomment");
    expect(document.body.textContent).toContain("Edit highlight comment");
    expect(document.body.textContent).toContain("Comment");
    expect(field.value).toBe("old\ncomment");
  });

  it("saves the typed comment", async () => {
    const { field, answer, service } = await open();
    type(field, "My thought,\nover two lines");
    document.querySelector<HTMLFormElement>("#highlight-comment-form")!.requestSubmit();
    expect(await answer).toBe("My thought,\nover two lines");
    expect(service.commentRequest()).toBeNull();
  });

  it("saves with Ctrl+Enter or Cmd+Enter in the field", async () => {
    for (const init of [{ ctrlKey: true }, { metaKey: true }]) {
      const { field, answer } = await open();
      type(field, "quick");
      field.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, ...init }));
      expect(await answer).toBe("quick");
    }
  });

  it("gives null for Cancel", async () => {
    const { field, answer } = await open("kept");
    type(field, "dropped");
    document.querySelector<HTMLElement>("button.cancel")!.click();
    expect(await answer).toBeNull();
  });
});
