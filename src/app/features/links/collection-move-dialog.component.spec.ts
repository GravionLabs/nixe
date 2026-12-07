// @vitest-environment jsdom
import "@angular/compiler";
import { signal } from "@angular/core";
import { TestBed } from "@angular/core/testing";
import { BrowserTestingModule, platformBrowserTesting } from "@angular/platform-browser/testing";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn() }));

import { invoke } from "@tauri-apps/api/core";

import { NewLinkService } from "../../core/links/new-link.service";
import { WorkspaceService } from "../../core/workspace/workspace.service";
import { CollectionActionsService } from "./collection-actions.service";
import { CollectionMoveDialogComponent } from "./collection-move-dialog.component";

describe("CollectionMoveDialogComponent", () => {
  const moving = signal<string | null>(null);
  const vaultRoot = signal<string | null>("/v");
  const move = vi.fn();

  beforeAll(() => TestBed.initTestEnvironment(BrowserTestingModule, platformBrowserTesting()));

  beforeEach(() => {
    vi.clearAllMocks();
    moving.set("Bank/Email");
    vaultRoot.set("/v");
    move.mockResolvedValue(true);
    vi.mocked(invoke).mockImplementation(async (command: string) =>
      command === "list_folders" ? ["Bank", "Bank/Email", "Bank/Email/Old", "Work"] : undefined,
    );
    TestBed.resetTestingModule();
    TestBed.overrideComponent(CollectionMoveDialogComponent, { set: { styleUrl: undefined } });
    TestBed.configureTestingModule({
      providers: [
        { provide: CollectionActionsService, useValue: { moving, move } },
        { provide: NewLinkService, useValue: { linksFolder: () => "Links" } },
        { provide: WorkspaceService, useValue: { vaultRoot } },
      ],
    });
  });

  async function shown() {
    const fixture = TestBed.createComponent(CollectionMoveDialogComponent);
    const settle = async () => {
      for (let i = 0; i < 3; i++) {
        fixture.detectChanges();
        await new Promise((resolve) => setTimeout(resolve));
      }
    };
    await settle();
    // The members of the template.
    const dialog = fixture.componentInstance as unknown as {
      options(): { label: string; value: string }[];
      target: { (): string; set(value: string): void };
      error(): string;
      submit(event: Event): Promise<void>;
    };
    const submit = async () => {
      await dialog.submit(new Event("submit"));
      await settle();
    };
    const element = fixture.nativeElement as HTMLElement;
    const button = () =>
      document.body.querySelector<HTMLButtonElement>('button[form="collection-move-form"]')!;
    const press = async (selector?: string) => {
      (selector ? document.body.querySelector<HTMLButtonElement>(selector)! : button()).click();
      await settle();
    };
    const text = () => `${element.textContent} ${document.body.textContent}`;
    return { dialog, submit, button, press, text };
  }

  it("offers the links folder and the collections without itself and its sub collections", async () => {
    const { dialog } = await shown();
    expect(dialog.options()).toEqual([
      { label: "Links", value: "" },
      { label: "Links/Bank", value: "Bank" },
      { label: "Links/Work", value: "Work" },
    ]);
  });

  it("starts with the parent, which moves nothing", async () => {
    const { dialog, submit } = await shown();
    expect(dialog.target()).toBe("Bank");
    await submit();
    expect(move).not.toHaveBeenCalled();
  });

  it("keeps Move enabled and says on the field why the parent moves nothing", async () => {
    const { dialog, button, press, text } = await shown();
    const reason = "The collection is in this folder already";
    expect(button().disabled).toBe(false);
    expect(text()).not.toContain(reason);
    await press();
    expect(text()).toContain(reason);
    expect(move).not.toHaveBeenCalled();
    dialog.target.set("Work");
    await press();
    expect(text()).not.toContain(reason);
    expect(move).toHaveBeenCalledExactlyOnceWith("Bank/Email", "Work");
  });

  it("says that the collections could not be loaded and loads them again on Retry", async () => {
    vi.mocked(invoke).mockRejectedValueOnce(new Error("no access"));
    const { dialog, press, text } = await shown();
    const failure = "The collections could not be loaded: no access";
    expect(text()).toContain(failure);
    expect(dialog.options()).toEqual([{ label: "Links", value: "" }]);
    await press("button.retry");
    expect(text()).not.toContain(failure);
    expect(dialog.options()).toHaveLength(3);
  });

  it("moves into the chosen target and closes", async () => {
    const { dialog, submit } = await shown();
    dialog.target.set("");
    await submit();
    expect(move).toHaveBeenCalledExactlyOnceWith("Bank/Email", "");
    expect(moving()).toBeNull();
  });

  it("stays open with the reason of a refused move", async () => {
    move.mockRejectedValue(new Error("Not moved: Email already exists in Work."));
    const { dialog, submit } = await shown();
    dialog.target.set("Work");
    await submit();
    expect(dialog.error()).toBe("Not moved: Email already exists in Work.");
    expect(moving()).toBe("Bank/Email");
  });

  it("stays open when the question is declined", async () => {
    move.mockResolvedValue(false);
    const { dialog, submit } = await shown();
    dialog.target.set("Work");
    await submit();
    expect(moving()).toBe("Bank/Email");
  });

  it("moves nothing when another vault was opened", async () => {
    const { dialog, submit } = await shown();
    dialog.target.set("Work");
    vaultRoot.set("/other");
    await submit();
    expect(move).not.toHaveBeenCalled();
    expect(moving()).toBeNull();
  });
});
