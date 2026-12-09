// @vitest-environment jsdom
import "@angular/compiler";
import { Input, Output } from "@angular/core";
import { TestBed } from "@angular/core/testing";
import { BrowserTestingModule, platformBrowserTesting } from "@angular/platform-browser/testing";
import { HxConfirmationService } from "@gravionlabs/helix-ui";
import { type Mock, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/plugin-dialog", () => ({ open: vi.fn() }));
vi.mock("@tauri-apps/plugin-opener", () => ({ revealItemInDir: vi.fn() }));

import type { RepositoryReview } from "../../core/file/backend";
import { SettingsService } from "../../core/settings/settings.service";
import { VaultProfilesService } from "../../core/workspace/vault-profiles.service";
import { ProfileRepositoriesComponent } from "./profile-repositories.component";
import { RepositoryReviewComponent } from "./repository-review.component";

// JIT does not see signal inputs and outputs.
Input({ isSignal: true } as Input)(RepositoryReviewComponent.prototype, "review");
Output()(RepositoryReviewComponent.prototype, "confirmed");
Output()(RepositoryReviewComponent.prototype, "cancelled");

const ID = "github.com/a/b";
const URL = "https://github.com/a/b";
const review = (confirmed: string | null): RepositoryReview => ({
  id: ID,
  commit: "c2",
  confirmed,
  faults: [{ folder: "broken", reason: "profile.json is missing" }],
  profiles: [
    {
      id: `${ID}/lab`,
      name: { en: "Lab" },
      change: confirmed === null ? "added" : "changed",
      newPaths: ["In"],
      newSkills: ["vault-inbox"],
      droppedSkills: ["evil"],
      texts: [
        {
          path: "assets/en/rules.md",
          rules: true,
          change: "added",
          source: "## Lab\n<img src=x>**bold**",
        },
      ],
    },
  ],
});

type Setup = (service: { repositories: Mock<() => Promise<unknown[]>> }) => void;

async function render(confirmed = true, setup: Setup = () => {}) {
  const service = {
    repositories: vi.fn<() => Promise<unknown[]>>().mockResolvedValue([
      {
        id: ID,
        url: URL,
        commit: "c1",
        faults: [{ folder: "old", reason: "no good" }],
      },
    ]),
    addRepository: vi.fn().mockResolvedValue(review(null)),
    updateRepository: vi.fn().mockResolvedValue(review("c1")),
    confirmRepository: vi.fn().mockResolvedValue(undefined),
    discardRepository: vi.fn().mockResolvedValue(undefined),
    removeRepository: vi.fn().mockResolvedValue(undefined),
  };
  setup(service);
  TestBed.configureTestingModule({
    providers: [
      { provide: VaultProfilesService, useValue: service },
      {
        provide: HxConfirmationService,
        useValue: { confirmAsync: vi.fn().mockResolvedValue(confirmed) },
      },
      { provide: SettingsService, useValue: { gitEnterpriseHost: () => "ghe.example.com" } },
    ],
  });
  for (const type of [ProfileRepositoriesComponent, RepositoryReviewComponent])
    TestBed.overrideComponent(type, { set: { styleUrl: undefined } });
  const fixture = TestBed.createComponent(ProfileRepositoriesComponent);
  const changed = vi.fn();
  fixture.componentInstance.changed.subscribe(changed);
  const settle = async () => {
    fixture.detectChanges();
    await fixture.whenStable();
    await new Promise((resolve) => setTimeout(resolve));
    fixture.detectChanges();
  };
  await settle();
  const text = () => document.body.textContent ?? "";
  const click = async (label: string) => {
    const found = [...document.body.querySelectorAll("button")].find(
      (b) => b.textContent?.trim() === label,
    );
    if (!found) throw new Error(`no button ${label}`);
    found.click();
    await settle();
  };
  const type = async (value: string) => {
    const input = document.body.querySelector("input")!;
    input.value = value;
    input.dispatchEvent(new Event("input"));
    await settle();
  };
  const dialog = () => document.body.querySelector('[role="dialog"]');
  return { service, changed, text, click, type, dialog, settle };
}

describe("ProfileRepositoriesComponent", () => {
  beforeAll(() => TestBed.initTestEnvironment(BrowserTestingModule, platformBrowserTesting()));

  beforeEach(() => {
    TestBed.resetTestingModule();
    document.body.innerHTML = "";
  });

  it("lists the repositories with the profiles that are refused", async () => {
    const { text } = await render();
    expect(text()).toContain(ID);
    expect(text()).toContain("no good");
  });

  it("fetches nothing on its own", async () => {
    const { service } = await render();
    expect(service.addRepository).not.toHaveBeenCalled();
    expect(service.updateRepository).not.toHaveBeenCalled();
  });

  it.each(["", "http://github.com/a/b", "https://example.com/a/b", "https://x@github.com/a/b"])(
    "refuses the URL %s at its field",
    async (url) => {
      const { service, text, click, type } = await render();
      await type(url);
      await click("Add repository…");
      expect(text()).toContain("Enter an https URL");
      expect(service.addRepository).not.toHaveBeenCalled();
    },
  );

  it("shows every text of an added repository as plain source and confirms its commit", async () => {
    const { service, changed, text, click, type, dialog } = await render();
    await type(` ${URL} `);
    await click("Add repository…");
    expect(service.addRepository).toHaveBeenCalledWith(URL);
    const pre = dialog()!.querySelector("pre")!;
    expect(pre.textContent).toBe("## Lab\n<img src=x>**bold**");
    expect(pre.querySelector("*")).toBeNull();
    for (const part of ["rules for agents", "vault-inbox", "evil", "broken", "c2"])
      expect(text()).toContain(part);
    expect(service.confirmRepository).not.toHaveBeenCalled();

    await click("Use these profiles");
    expect(service.confirmRepository).toHaveBeenCalledWith(ID, "c2");
    expect(service.discardRepository).not.toHaveBeenCalled();
    expect(changed).toHaveBeenCalledOnce();
    expect(dialog()).toBeNull();
  });

  it("drops an added repository that is not confirmed", async () => {
    const { service, changed, click, type } = await render();
    await type(URL);
    await click("Add repository…");
    await click("Cancel");
    expect(service.discardRepository).toHaveBeenCalledExactlyOnceWith(ID);
    expect(service.confirmRepository).not.toHaveBeenCalled();
    expect(changed).not.toHaveBeenCalled();
  });

  it("cannot confirm a new repository without a usable profile", async () => {
    const { service, click, type } = await render();
    service.addRepository.mockResolvedValue({ ...review(null), profiles: [] });
    await type(URL);
    await click("Add repository…");
    await click("Use these profiles");
    expect(service.confirmRepository).not.toHaveBeenCalled();
  });

  it("takes an update only after it is confirmed", async () => {
    const { service, changed, click } = await render();
    await click("Update");
    await click("Cancel");
    expect(service.confirmRepository).not.toHaveBeenCalled();
    expect(service.discardRepository).not.toHaveBeenCalled();
    await click("Update");
    await click("Use this version");
    expect(service.confirmRepository).toHaveBeenCalledExactlyOnceWith(ID, "c2");
    expect(changed).toHaveBeenCalledOnce();
  });

  it("says when there is nothing new", async () => {
    const { service, text, click, dialog } = await render();
    service.updateRepository.mockResolvedValue({ ...review("c2"), profiles: [] });
    await click("Update");
    expect(dialog()).toBeNull();
    expect(text()).toContain(`${ID} has nothing new.`);
  });

  it.each([
    [{ code: "network", params: {}, detail: "x" }, "The server could not be reached"],
    [{ code: "auth-required", params: { host: "github.com" }, detail: "x" }, "Sign in in the"],
    [{ code: "repository-missing", params: {}, detail: "x" }, "The repository was not found"],
  ])("shows why a fetch failed", async (error, message) => {
    const { service, text, click } = await render();
    service.updateRepository.mockRejectedValue(error);
    await click("Update");
    expect(text()).toContain(message);
  });

  it("marks the URL as required and gives its example as a hint", async () => {
    const { text } = await render();
    const input = document.body.querySelector("input")!;
    expect(input.getAttribute("aria-required")).toBe("true");
    expect(input.placeholder).toBe("");
    expect(text()).toContain("For example https://");
  });

  it("shows a loading, an empty and an error state with a retry that runs once", async () => {
    let finish = (_: unknown[]) => {};
    const waiting = () => new Promise<unknown[]>((resolve) => (finish = resolve));
    const { service, text, click, settle } = await render(true, (fake) => {
      fake.repositories.mockRejectedValueOnce("no access").mockImplementation(waiting);
    });
    expect(text()).toContain("no access");
    expect(text()).not.toContain("No repositories yet");
    await click("Retry");
    const retry = [...document.body.querySelectorAll("button")].find((b) =>
      b.textContent?.includes("Retry"),
    )!;
    // A loading button of Helix takes no click.
    expect(retry.getAttribute("aria-busy")).toBe("true");
    await click(retry.textContent!.trim());
    expect(service.repositories).toHaveBeenCalledTimes(2);
    finish([]);
    await settle();
    expect(text()).toContain("No repositories yet");

    TestBed.resetTestingModule();
    document.body.innerHTML = "";
    await render(true, (fake) => {
      fake.repositories.mockImplementation(waiting);
    });
    expect(document.body.querySelector('[role="status"] hx-skeleton')).not.toBeNull();
  });

  it.each(["Add repository…", "Update"])("shows a progress bar while %s fetches", async (label) => {
    const { service, click, type, settle } = await render();
    let fail = (_: unknown) => {};
    const pending = new Promise<never>((_, reject) => (fail = reject));
    service.addRepository.mockReturnValue(pending);
    service.updateRepository.mockReturnValue(pending);
    const bar = () => document.body.querySelector("hx-progress-bar");
    await type(URL);
    expect(bar()).toBeNull();
    await click(label);
    expect(bar()).not.toBeNull();
    fail("gone");
    await settle();
    expect(bar()).toBeNull();
    // The refusal of an add is in the form, above its submit button.
    const error = [...document.body.querySelectorAll("hx-message")].find((message) =>
      message.textContent?.includes("gone"),
    )!;
    expect(error.closest("form") !== null).toBe(label !== "Update");
    const submit = document.body.querySelector('button[type="submit"]')!;
    expect(error.compareDocumentPosition(submit)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
  });

  it("shows no error at the URL field after an add", async () => {
    const { text, click, type, settle } = await render();
    await type(URL);
    await click("Add repository…");
    await click("Use these profiles");
    const input = document.body.querySelector("input")!;
    expect(input.value).toBe("");
    input.dispatchEvent(new Event("blur"));
    await settle();
    expect(text()).not.toContain("Enter an https URL");
  });

  it("removes a repository only after the question", async () => {
    const declined = await render(false);
    await declined.click("Remove…");
    expect(declined.service.removeRepository).not.toHaveBeenCalled();
    TestBed.resetTestingModule();
    document.body.innerHTML = "";
    const { service, changed, click } = await render(true);
    await click("Remove…");
    expect(service.removeRepository).toHaveBeenCalledWith(ID);
    expect(changed).toHaveBeenCalledOnce();
  });
});
