// @vitest-environment jsdom
import "@angular/compiler";
import { TestBed } from "@angular/core/testing";
import { BrowserTestingModule, platformBrowserTesting } from "@angular/platform-browser/testing";
import { HxConfirmationService } from "@gravionlabs/helix-ui";
import { beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/plugin-opener", () => ({ revealItemInDir: vi.fn() }));

import { VaultProfilesService } from "../../core/workspace/vault-profiles.service";
import { SaveVaultProfileComponent } from "./save-vault-profile.component";

const contents = {
  language: "en",
  roles: [{ role: "recipes", path: "Kitchen", description: "What is cooked" }],
  files: [{ role: "school-profile", path: "Me.md" }],
  templateFolder: "Templates",
  templates: ["Note.md"],
  rules: "- ISO dates.",
};

const profile = (id: string, source: "builtin" | "own") => ({ id, source });

function fakeService() {
  return {
    contents: vi.fn().mockResolvedValue(contents),
    list: vi.fn().mockResolvedValue([profile("para", "builtin"), profile("mine", "own")]),
    own: vi.fn().mockResolvedValue({ folder: "/data", faults: [{ id: "broken", reason: "x" }] }),
    saveVault: vi.fn().mockResolvedValue(undefined),
    open: vi.fn(),
    closeSave: vi.fn(),
  };
}

async function render(setup: (service: ReturnType<typeof fakeService>) => void = () => {}) {
  const service = fakeService();
  setup(service);
  const confirmation = { confirmAsync: vi.fn().mockResolvedValue(false) };
  TestBed.resetTestingModule();
  document.body.innerHTML = "";
  TestBed.configureTestingModule({
    providers: [
      { provide: VaultProfilesService, useValue: service },
      { provide: HxConfirmationService, useValue: confirmation },
    ],
  });
  TestBed.overrideComponent(SaveVaultProfileComponent, { set: { styleUrl: undefined } });
  const fixture = TestBed.createComponent(SaveVaultProfileComponent);
  const settle = async () => {
    fixture.detectChanges();
    await fixture.whenStable();
    await new Promise((resolve) => setTimeout(resolve));
    fixture.detectChanges();
  };
  await settle();
  const el = document.body;
  const button = (label: string) =>
    [...el.querySelectorAll("button")].find((b) => b.textContent?.trim() === label);
  const click = async (label: string) => {
    button(label)!.click();
    await settle();
  };
  const type = async (index: number, value: string) => {
    const input = el.querySelectorAll("input")[index];
    input.value = value;
    input.dispatchEvent(new Event("input"));
    await settle();
  };
  const fill = async (id: string) => {
    await type(0, id);
    await type(1, " Mine ");
    await click("Save profile");
  };
  return { service, confirmation, el, button, click, fill };
}

describe("SaveVaultProfileComponent", () => {
  beforeAll(() => TestBed.initTestEnvironment(BrowserTestingModule, platformBrowserTesting()));

  it("lists what the profile will hold before it writes", async () => {
    const { el, service } = await render();
    for (const text of [
      "recipes",
      "Kitchen",
      "What is cooked",
      "Me.md",
      "Templates/Note.md",
      "- ISO dates.",
    ]) {
      expect(el.textContent).toContain(text);
    }
    expect(service.saveVault).not.toHaveBeenCalled();
  });

  it("starts on the Id field while the vault is still read", async () => {
    const { el, button } = await render((service) =>
      service.contents.mockReturnValue(new Promise(() => {})),
    );
    expect(el.querySelector('[role="status"]')).not.toBeNull();
    expect(button("Save profile")).toBeUndefined();
    // The order `hx-dialog` picks its focus by: the first tabbable element of the dialog.
    const first = el.querySelector("cdk-dialog-container :is(a, button, input, [tabindex='0'])");
    expect(first).toBe(el.querySelector("input"));
  });

  it("saves what was listed and shows the profiles", async () => {
    const { service, fill } = await render();
    await fill("kitchen");
    expect(service.saveVault).toHaveBeenCalledWith("kitchen", "Mine", contents);
    expect(service.closeSave).toHaveBeenCalled();
    expect(service.open).toHaveBeenCalled();
  });

  it.each(["para", "mine", "broken", "No Id"])("does not save the id %s", async (id) => {
    const { service, fill } = await render();
    await fill(id);
    expect(service.saveVault).not.toHaveBeenCalled();
  });

  it("shows why the vault cannot be a profile and offers no save", async () => {
    const { el, button } = await render((service) =>
      service.contents.mockRejectedValue("the vault has no folder roles"),
    );
    expect(el.textContent).toContain("the vault has no folder roles");
    expect(button("Retry")).toBeDefined();
    expect(button("Save profile")).toBeUndefined();
  });

  it("lists the vault again when it changed since", async () => {
    const { service, el, fill } = await render((s) =>
      s.saveVault.mockRejectedValue("changed-on-disk"),
    );
    await fill("kitchen");
    expect(service.contents).toHaveBeenCalledTimes(2);
    expect(el.textContent).toContain("The vault changed.");
    expect(service.closeSave).not.toHaveBeenCalled();
  });

  it("asks before a typed entry is discarded", async () => {
    const { service, confirmation, click, el } = await render();
    const input = el.querySelectorAll("input")[0];
    input.value = "kitchen";
    input.dispatchEvent(new Event("input"));
    await click("Cancel");
    expect(confirmation.confirmAsync).toHaveBeenCalled();
    expect(service.closeSave).not.toHaveBeenCalled();
  });
});
