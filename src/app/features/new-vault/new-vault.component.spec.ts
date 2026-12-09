// @vitest-environment jsdom
import "@angular/compiler";
import { signal } from "@angular/core";
import { TestBed } from "@angular/core/testing";
import { BrowserTestingModule, platformBrowserTesting } from "@angular/platform-browser/testing";
import { beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/plugin-dialog", () => ({ open: vi.fn() }));

import { NewVaultService } from "../../core/workspace/new-vault.service";
import { VaultProfilesService } from "../../core/workspace/vault-profiles.service";
import { NewVaultComponent } from "./new-vault.component";

function render(canCreate = true, error = "") {
  const vault = {
    visible: signal(true),
    profiles: signal([
      {
        id: "para",
        version: 1,
        name: { en: "PARA", de: "PARA" },
        description: { en: "Projects and areas" },
        languages: ["en", "de"],
        skills: [],
      },
    ]),
    selected: signal<string[]>([]),
    folder: signal("/v"),
    language: signal("en"),
    languages: signal(["en", "de"]),
    creating: signal(false),
    remote: signal(""),
    installSkills: signal(true),
    canInstallSkills: true,
    skills: signal(["vault-setup"]),
    error: signal(error),
    preview: signal<unknown[] | null>([{}]),
    foreignRules: signal([
      { profile: "github.com/a/b/lab", repository: "github.com/a/b", text: "## Lab\n<b>x</b>" },
    ]),
    previewPaths: signal(["Projects/"]),
    canCreate: signal(canCreate),
    toggle: vi.fn(),
    setLanguage: vi.fn(),
    chooseFolder: vi.fn().mockResolvedValue(undefined),
    create: vi.fn().mockResolvedValue(undefined),
    close: vi.fn(),
  };
  TestBed.resetTestingModule();
  TestBed.configureTestingModule({ providers: [{ provide: NewVaultService, useValue: vault }] });
  TestBed.overrideComponent(NewVaultComponent, { set: { styleUrl: undefined } });
  const fixture = TestBed.createComponent(NewVaultComponent);
  fixture.detectChanges();
  return { vault, el: document.body, fixture };
}

describe("NewVaultComponent", () => {
  beforeAll(() => TestBed.initTestEnvironment(BrowserTestingModule, platformBrowserTesting()));

  it("shows the rules of a fetched profile as plain source with its repository (#1246)", () => {
    const { el } = render();
    expect(el.querySelector("pre")?.textContent).toBe("## Lab\n<b>x</b>");
    expect(el.textContent).toContain("Rules for agents from github.com/a/b");
  });

  const button = (el: HTMLElement, label: string) =>
    [...el.querySelectorAll<HTMLButtonElement>("button")].find(
      (b) => b.textContent?.trim() === label,
    )!;

  it("lists the profile with its description and the preview paths", () => {
    const { el } = render();
    expect(el.textContent).toContain("PARA");
    expect(el.textContent).toContain("Projects and areas");
    expect(el.querySelector(".preview")?.textContent).toContain("Projects/");
  });

  it("ticking a profile asks the service", () => {
    const { vault, el, fixture } = render();
    el.querySelector<HTMLInputElement>('input[type="checkbox"]')!.click();
    fixture.detectChanges();
    expect(vault.toggle).toHaveBeenCalledWith("para");
  });

  it("disables Create until the form can create, and shows an error", () => {
    const { el } = render(false, "folder is not empty");
    expect(button(el, "Create vault").disabled).toBe(true);
    expect(el.textContent).toContain("folder is not empty");
  });

  it("the form submit creates", () => {
    const { vault, el } = render();
    el.querySelector<HTMLFormElement>("#new-vault-form")!.dispatchEvent(
      new Event("submit", { cancelable: true }),
    );
    expect(vault.create).toHaveBeenCalled();
  });

  it("offers the remote and the skills install, and passes them to the service", () => {
    const { vault, el } = render();
    const remote = el.querySelector<HTMLInputElement>(
      'input[placeholder="Paste the URL of the repository"]',
    )!;
    remote.value = "https://example.com/v.git";
    remote.dispatchEvent(new Event("input"));
    expect(vault.remote()).toBe("https://example.com/v.git");
    const box = [...el.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')].at(-1)!;
    expect(el.textContent).toContain("Install the skills of the profiles");
    box.click();
    expect(vault.installSkills()).toBe(false);
  });

  it("links to the vault profiles", () => {
    const { el } = render();
    button(el, "Vault profiles…").click();
    expect(TestBed.inject(VaultProfilesService).visible()).toBe(true);
  });
});
