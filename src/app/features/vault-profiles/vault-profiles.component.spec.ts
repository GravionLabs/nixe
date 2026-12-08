// @vitest-environment jsdom
import "@angular/compiler";
import { TestBed } from "@angular/core/testing";
import { BrowserTestingModule, platformBrowserTesting } from "@angular/platform-browser/testing";
import { HxConfirmationService } from "@gravionlabs/helix-ui";
import { beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/plugin-opener", () => ({ revealItemInDir: vi.fn() }));

import { VaultProfilesService } from "../../core/workspace/vault-profiles.service";
import { VaultProfilesComponent } from "./vault-profiles.component";

const profile = (id: string, source: "builtin" | "own") => ({
  id,
  version: 1,
  name: { en: id.toUpperCase() },
  description: { en: "" },
  languages: ["en"],
  skills: [],
  source,
});

async function render(confirmed = true) {
  const service = {
    list: vi.fn().mockResolvedValue([profile("para", "builtin"), profile("mine", "own")]),
    own: vi.fn().mockResolvedValue({
      folder: "/data/profiles",
      faults: [{ id: "broken", reason: "profile.json is missing" }],
    }),
    copy: vi.fn().mockResolvedValue(undefined),
    remove: vi.fn().mockResolvedValue(undefined),
    reveal: vi.fn().mockResolvedValue(undefined),
    close: vi.fn(),
  };
  const confirmation = { confirmAsync: vi.fn().mockResolvedValue(confirmed) };
  TestBed.resetTestingModule();
  document.body.innerHTML = "";
  TestBed.configureTestingModule({
    providers: [
      { provide: VaultProfilesService, useValue: service },
      { provide: HxConfirmationService, useValue: confirmation },
    ],
  });
  TestBed.overrideComponent(VaultProfilesComponent, { set: { styleUrl: undefined } });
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
  return { service, confirmation, el, rows, row, buttons, click, type };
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

  it("offers Copy for a built-in profile and no delete, and the folder of an own one", async () => {
    const { row, buttons } = await render();
    expect(buttons(row("para"))).toEqual(["Copy…"]);
    expect(buttons(row("mine"))).toEqual(["Show in folder", "Delete…"]);
    expect(buttons(row("broken"))).toEqual(["Show in folder", "Delete…"]);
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

  it("shows the folder of an own profile", async () => {
    const { service, row, click } = await render();
    await click(row("mine"), "Show in folder");
    expect(service.reveal).toHaveBeenCalledWith("/data/profiles", "mine");
  });
});
