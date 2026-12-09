// @vitest-environment jsdom
import "@angular/compiler";
import { Input, Output, ViewChild } from "@angular/core";
import { TestBed } from "@angular/core/testing";
import { BrowserTestingModule, platformBrowserTesting } from "@angular/platform-browser/testing";
import { HxConfirmationService } from "@gravionlabs/helix-ui";
import { beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/plugin-dialog", () => ({ open: vi.fn() }));
vi.mock("@tauri-apps/plugin-opener", () => ({ revealItemInDir: vi.fn() }));

import { SettingsService } from "../../core/settings/settings.service";
import { TabsService } from "../../core/tabs/tabs.service";
import { NewVaultService } from "../../core/workspace/new-vault.service";
import { VaultProfileEditService } from "../../core/workspace/vault-profile-edit.service";
import { VaultProfilesService } from "../../core/workspace/vault-profiles.service";
import { ProfileRepositoriesComponent } from "./profile-repositories.component";
import { RepositoryReviewComponent } from "./repository-review.component";
import { VaultProfilesComponent } from "./vault-profiles.component";

// JIT does not see signal inputs and outputs.
Input({ isSignal: true } as Input)(RepositoryReviewComponent.prototype, "review");
Output()(ProfileRepositoriesComponent.prototype, "changed");
ViewChild(ProfileRepositoriesComponent, { isSignal: true } as ViewChild)(
  VaultProfilesComponent.prototype,
  "repositories",
);

const profile = (id: string, source: "builtin" | "own") => ({
  id,
  version: 1,
  name: { en: id.toUpperCase() },
  description: { en: "" },
  languages: ["en"],
  skills: [],
  source,
});

function fakeService() {
  return {
    list: vi
      .fn<() => Promise<unknown[]>>()
      .mockResolvedValue([profile("para", "builtin"), profile("mine", "own")]),
    own: vi.fn().mockResolvedValue({
      folder: "/data/profiles",
      faults: [{ id: "broken", reason: "profile.json is missing" }],
    }),
    repositories: vi.fn().mockResolvedValue([]),
    copy: vi.fn().mockResolvedValue(undefined),
    remove: vi.fn().mockResolvedValue(undefined),
    reveal: vi.fn().mockResolvedValue(undefined),
    close: vi.fn(),
  };
}

type Service = ReturnType<typeof fakeService>;

async function render(confirmed = true, setup: (service: Service) => void = () => {}) {
  const service = fakeService();
  setup(service);
  const confirmation = { confirmAsync: vi.fn().mockResolvedValue(confirmed) };
  const tabs = { openProfile: vi.fn(), closeProfile: vi.fn() };
  const newVault = { close: vi.fn() };
  const edits = { forget: vi.fn() };
  TestBed.resetTestingModule();
  document.body.innerHTML = "";
  TestBed.configureTestingModule({
    providers: [
      { provide: VaultProfilesService, useValue: service },
      { provide: HxConfirmationService, useValue: confirmation },
      { provide: TabsService, useValue: tabs },
      { provide: NewVaultService, useValue: newVault },
      { provide: VaultProfileEditService, useValue: edits },
      { provide: SettingsService, useValue: { gitEnterpriseHost: () => "" } },
    ],
  });
  for (const type of [
    VaultProfilesComponent,
    ProfileRepositoriesComponent,
    RepositoryReviewComponent,
  ])
    TestBed.overrideComponent(type, { set: { styleUrl: undefined } });
  const fixture = TestBed.createComponent(VaultProfilesComponent);
  const settle = async () => {
    fixture.detectChanges();
    await fixture.whenStable();
    await new Promise((resolve) => setTimeout(resolve));
    fixture.detectChanges();
  };
  await settle();
  const el = document.body;
  const rows = () => [...el.querySelectorAll("li")];
  const row = (id: string) => rows().find((li) => li.querySelector("code")?.textContent === id)!;
  const buttons = (within: Element) =>
    [...within.querySelectorAll("button")].map((b) => b.textContent?.trim());
  const click = async (within: Element, label: string) => {
    [...within.querySelectorAll("button")].find((b) => b.textContent?.trim() === label)!.click();
    await settle();
  };
  const type = async (index: number, value: string) => {
    const input = el.querySelectorAll("input")[index];
    input.value = value;
    input.dispatchEvent(new Event("input"));
    await settle();
  };
  return {
    service,
    confirmation,
    tabs,
    newVault,
    edits,
    el,
    rows,
    row,
    buttons,
    click,
    type,
    settle,
  };
}

async function pressEscape() {
  const key = { key: "Escape", code: "Escape", keyCode: 27, bubbles: true };
  document.querySelector('[role="dialog"]')!.dispatchEvent(new KeyboardEvent("keydown", key));
  await new Promise((resolve) => setTimeout(resolve));
}

describe("VaultProfilesComponent", () => {
  beforeAll(() => TestBed.initTestEnvironment(BrowserTestingModule, platformBrowserTesting()));

  it("lists the profiles with their source and the fault of a broken own one", async () => {
    const { rows, row } = await render();
    expect(rows()).toHaveLength(3);
    expect(row("para").textContent).toContain("built-in");
    expect(row("mine").textContent).toContain("own");
    expect(row("broken").textContent).toContain("profile.json is missing");
  });

  it("lists a fetched profile with its repository and without actions (#1246)", async () => {
    const id = "github.com/a/b/lab";
    const fetched = {
      ...profile(id, "own"),
      source: "fetched" as const,
      repository: "github.com/a/b",
      droppedSkills: ["evil"],
    };
    const { row, buttons } = await render(true, (service) =>
      service.list.mockResolvedValue([fetched]),
    );
    expect(row(id).textContent).toContain("from github.com/a/b");
    expect(row(id).textContent).toContain("Skills not offered: evil");
    expect(buttons(row(id))).toEqual([]);
  });

  it("offers Copy for a built-in profile and no delete, and the folder of an own one", async () => {
    const { row, buttons } = await render();
    expect(buttons(row("para"))).toEqual(["Copy…"]);
    expect(buttons(row("mine"))).toEqual(["Edit…", "Show in folder", "Delete…"]);
    expect(buttons(row("broken"))).toEqual(["Edit…", "Show in folder", "Delete…"]);
  });

  it.each([
    ["My Para", "lowercase letters"],
    ["para", "built-in profile has this id"],
    ["mine", "own profile has this id"],
    ["broken", "own profile has this id"],
  ])("refuses the id %s at its field", async (id, message) => {
    const { service, el, row, click, type } = await render();
    await click(row("para"), "Copy…");
    await type(0, id);
    await type(1, "Name");
    await click(el, "Copy profile");
    expect(el.querySelector("hx-field")!.textContent).toContain(message);
    expect(service.copy).not.toHaveBeenCalled();
  });

  it("asks for a name", async () => {
    const { service, el, row, click, type } = await render();
    await click(row("para"), "Copy…");
    await type(0, "my-para");
    await click(el, "Copy profile");
    expect(el.textContent).toContain("Enter a name.");
    expect(service.copy).not.toHaveBeenCalled();
  });

  it("copies and returns to the list", async () => {
    const { service, el, row, rows, click, type } = await render();
    await click(row("para"), "Copy…");
    await type(0, "my-para");
    await type(1, " My PARA ");
    await click(el, "Copy profile");
    expect(service.copy).toHaveBeenCalledWith("para", "my-para", "My PARA");
    expect(service.list).toHaveBeenCalledTimes(2);
    expect(rows()).toHaveLength(3);
  });

  it("deletes an own profile only after the confirmation", async () => {
    const declined = await render(false);
    await declined.click(declined.row("mine"), "Delete…");
    expect(declined.confirmation.confirmAsync).toHaveBeenCalledOnce();
    expect(declined.service.remove).not.toHaveBeenCalled();

    const accepted = await render();
    await accepted.click(accepted.row("mine"), "Delete…");
    expect(accepted.service.remove).toHaveBeenCalledWith("mine");
  });

  it("opens the manifest of an own profile in a tab and closes the dialogs", async () => {
    const { service, tabs, newVault, row, click } = await render();
    await click(row("mine"), "Edit…");
    expect(tabs.openProfile).toHaveBeenCalledWith("mine");
    expect(newVault.close).toHaveBeenCalled();
    expect(service.close).toHaveBeenCalled();
  });

  it("closes the editor of a deleted profile and drops its draft", async () => {
    const { tabs, edits, row, click } = await render();
    await click(row("mine"), "Delete…");
    expect(tabs.closeProfile).toHaveBeenCalledWith("mine");
    expect(edits.forget).toHaveBeenCalledWith("mine");
  });

  it("shows the folder of an own profile", async () => {
    const { service, row, click } = await render();
    await click(row("mine"), "Show in folder");
    expect(service.reveal).toHaveBeenCalledWith("/data/profiles", "mine");
  });

  it("shows an error of the id only after the first submit", async () => {
    const { el, row, click, type } = await render();
    await click(row("para"), "Copy…");
    await type(0, "para");
    expect(el.textContent).not.toContain("built-in profile has this id");
    await click(el, "Copy profile");
    expect(el.textContent).toContain("built-in profile has this id");

    await click(el, "Cancel");
    await click(row("para"), "Copy…");
    expect(el.textContent).not.toContain("built-in profile has this id");
    expect(el.textContent).not.toContain("Enter a name.");
  });

  it("leaves an unchanged copy form without asking", async () => {
    const { service, confirmation, el, row, rows, click } = await render();
    await click(row("para"), "Copy…");
    await click(el, "Cancel");
    expect(rows()).toHaveLength(3);

    await click(row("para"), "Copy…");
    await pressEscape();
    expect(service.close).toHaveBeenCalledOnce();
    expect(confirmation.confirmAsync).not.toHaveBeenCalled();
  });

  it.each(["Cancel", "Escape", "close button"])(
    "asks before %s drops a typed copy",
    async (way) => {
      const leave = async ({ el, click, settle }: Awaited<ReturnType<typeof render>>) => {
        if (way === "Cancel") return click(el, "Cancel");
        if (way === "Escape") await pressEscape();
        else el.querySelector<HTMLButtonElement>('button[aria-label="Close"]')!.click();
        await settle();
      };

      const kept = await render(false);
      await kept.click(kept.row("para"), "Copy…");
      await kept.type(0, "my-para");
      await leave(kept);
      expect(kept.confirmation.confirmAsync).toHaveBeenCalledWith(
        expect.objectContaining({ acceptLabel: "Discard", acceptSeverity: "danger" }),
      );
      expect(kept.el.querySelector("input")!.value).toBe("my-para");
      expect(kept.service.close).not.toHaveBeenCalled();

      const discarded = await render();
      await discarded.click(discarded.row("para"), "Copy…");
      await discarded.type(0, "my-para");
      await leave(discarded);
      expect(discarded.confirmation.confirmAsync).toHaveBeenCalledOnce();
      // Cancel goes back to the list, the other two close the dialog.
      const cancelled = way === "Cancel";
      expect(discarded.rows()).toHaveLength(cancelled ? 3 : 0);
      expect(discarded.service.close).toHaveBeenCalledTimes(cancelled ? 0 : 1);
    },
  );

  it.each(["Close", "Escape", "close button", "Edit…"])(
    "asks before %s drops a typed repository URL (#1246)",
    async (way) => {
      for (const discard of [false, true]) {
        const { service, confirmation, el, row, click, type, settle } = await render(discard);
        await type(0, "https://github.com/a/b");
        if (way === "Close") await click(el, "Close");
        else if (way === "Edit…") await click(row("mine"), "Edit…");
        else if (way === "Escape") await pressEscape();
        else el.querySelector<HTMLButtonElement>('button[aria-label="Close"]')!.click();
        await settle();
        expect(confirmation.confirmAsync).toHaveBeenCalledExactlyOnceWith(
          expect.objectContaining({ message: "The repository is not added yet." }),
        );
        expect(service.close).toHaveBeenCalledTimes(discard ? 1 : 0);
      }
    },
  );

  it("keeps a typed repository URL during a copy (#1246)", async () => {
    const { confirmation, el, row, click, type } = await render();
    await type(0, "https://github.com/a/b");
    await click(row("para"), "Copy…");
    expect(el.querySelector<HTMLElement>("app-profile-repositories")!.hidden).toBe(true);
    await click(el, "Cancel");
    expect(confirmation.confirmAsync).not.toHaveBeenCalled();
    expect(el.querySelector("input")!.value).toBe("https://github.com/a/b");
  });

  it("shows at the id field that the core found the id taken", async () => {
    const { el, row, click, type } = await render(true, (service) =>
      service.copy.mockRejectedValue({
        code: "already-exists",
        params: { path: "my-para" },
        detail: "already exists: my-para",
      }),
    );
    await click(row("para"), "Copy…");
    await type(0, "my-para");
    await type(1, "Name");
    await click(el, "Copy profile");
    expect(el.querySelector("hx-field")!.textContent).toContain("my-para already exists");
    expect(el.querySelector("hx-message")).toBeNull();
  });

  it("disables the actions of the rows while a delete runs", async () => {
    let finish = () => {};
    const { service, row, click, settle } = await render(true, (fake) =>
      fake.remove.mockReturnValue(new Promise<void>((resolve) => (finish = resolve))),
    );
    await click(row("mine"), "Delete…");
    const disabled = () => [...row("mine").querySelectorAll("button")].map((b) => b.disabled);
    expect(disabled()).toEqual([true, true, true]);
    finish();
    await settle();
    await click(row("mine"), "Show in folder");
    expect(disabled()).toEqual([false, false, false]);
    expect(service.reveal).toHaveBeenCalledOnce();
  });

  it("shows a loading state until the profiles are there", async () => {
    const { el } = await render(true, (service) =>
      service.list.mockReturnValue(new Promise(() => {})),
    );
    expect(el.querySelector('[role="status"] hx-skeleton')).not.toBeNull();
  });

  it("offers a retry when the profiles cannot be listed", async () => {
    const { el, rows, click } = await render(true, (service) =>
      service.list.mockRejectedValueOnce("no access"),
    );
    expect(el.textContent).toContain("no access");
    expect(rows()).toHaveLength(0);
    await click(el, "Retry");
    expect(rows()).toHaveLength(3);
    expect(el.textContent).not.toContain("no access");
  });

  it("offers a retry when the folder of the own profiles cannot be read", async () => {
    const { el, rows, buttons, click } = await render(true, (service) =>
      service.own.mockResolvedValueOnce({
        folder: "/data/profiles",
        faults: [{ id: null, reason: "permission denied" }],
      }),
    );
    const faulty = rows().find((li) => li.textContent?.includes("permission denied"))!;
    expect(buttons(faulty)).toEqual(["Retry"]);
    await click(faulty, "Retry");
    expect(el.textContent).not.toContain("permission denied");
    expect(rows()).toHaveLength(3);
  });
});
