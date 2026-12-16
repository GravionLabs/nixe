// @vitest-environment jsdom
import "@angular/compiler";
import { signal } from "@angular/core";
import { TestBed } from "@angular/core/testing";
import { BrowserTestingModule, platformBrowserTesting } from "@angular/platform-browser/testing";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";

import { DEFAULT_FILTER, type GraphFilter } from "../../core/graph/graph-core";
import { DEFAULT_CHOICE, GraphService, type GraphChoice } from "../../core/graph/graph.service";
import { GraphFiltersToggleComponent } from "./graph-filters-toggle.component";

beforeAll(() => {
  TestBed.initTestEnvironment(BrowserTestingModule, platformBrowserTesting());
});

beforeEach(() => {
  TestBed.resetTestingModule();
  TestBed.configureTestingModule({
    providers: [
      {
        provide: GraphService,
        // A small vault: orphans show by default.
        useValue: {
          filterOf: ({ filter }: GraphChoice) => ({ ...filter, orphans: filter.orphans ?? true }),
        },
      },
    ],
  });
});

function render(filter: Partial<GraphFilter> = {}, panel = false) {
  const choice = signal<GraphChoice>({
    ...DEFAULT_CHOICE,
    panel,
    filter: { ...DEFAULT_FILTER, ...filter },
  });
  const fixture = TestBed.createComponent(GraphFiltersToggleComponent);
  fixture.componentInstance.choice = choice;
  fixture.detectChanges();
  const element = fixture.nativeElement as HTMLElement;
  const button = element.querySelector<HTMLButtonElement>("button.filters-toggle")!;
  const described = () =>
    element.querySelector(`[id="${button.getAttribute("aria-describedby")}"]`);
  return {
    choice,
    element,
    button,
    click: () => {
      button.click();
      fixture.detectChanges();
    },
    state: () => ({
      name: button.getAttribute("aria-label"),
      expanded: button.getAttribute("aria-expanded"),
      pressed: button.classList.contains("filters-open"),
      count: element.querySelector(".filters-count")?.textContent!.trim() ?? null,
      description: described()?.textContent!.trim() ?? null,
    }),
  };
}

describe("GraphFiltersToggleComponent (#1518)", () => {
  it("has an icon and is separated from what follows", () => {
    const { button, element } = render();
    expect(button.querySelector("svg[aria-hidden=true]")).not.toBeNull();
    expect(element.querySelector("hx-divider")).not.toBeNull();
  });

  it("opens and closes the panel; pressed while it is open, with the same name", () => {
    const { choice, click, state } = render();
    expect(state()).toMatchObject({ name: "Filters", expanded: "false", pressed: false });
    click();
    expect(choice().panel).toBe(true);
    expect(state()).toMatchObject({ name: "Filters", expanded: "true", pressed: true });
    click();
    expect(choice().panel).toBe(false);
  });

  it("shows no count and no description with the default filters", () => {
    expect(render().state()).toMatchObject({ count: null, description: null });
  });

  it.each<[string, Partial<GraphFilter>]>([
    ["search", { query: "q" }],
    ["folder", { folder: "work" }],
    ["hidden folders, once for all of them", { hidden: ["Archive", "Daily"] }],
    ["tag", { tag: "x" }],
    ["min. links", { minLinks: 2 }],
    ["orphans", { orphans: false }],
    ["attachments", { attachments: true }],
    ["unresolved links", { unresolved: true }],
  ])("counts %s", (_, filter) => {
    expect(render(filter).state().count).toBe("1");
  });

  it.each<[string, Partial<GraphFilter>]>([
    ["a search of spaces", { query: "   " }],
    ["orphans switched to their default", { orphans: true }],
  ])("does not count %s", (_, filter) => {
    expect(render(filter).state().count).toBeNull();
  });

  it.each([false, true])(
    "adds the filters up and describes the button (panel open: %s)",
    (open) => {
      expect(render({ tag: "x", minLinks: 2 }, open).state()).toMatchObject({
        name: "Filters",
        count: "2",
        description: "Active filters: 2",
      });
    },
  );
});
