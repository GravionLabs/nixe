// @vitest-environment jsdom
import "@angular/compiler";
import { signal } from "@angular/core";
import { TestBed } from "@angular/core/testing";
import { BrowserTestingModule, platformBrowserTesting } from "@angular/platform-browser/testing";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));

import { DialogFake } from "../../../testing/dialog-fake";
import { DialogService } from "../dialog/dialog.service";
import { CommandRegistry } from "../commands/command-registry";
import { backend } from "../file/backend";
import {
  SKILLS_UPDATE_PRESET,
  VAULT_SETUP_INSTALL_PRESET,
  VAULT_SETUP_PRESET,
} from "../terminal/terminal-presets";
import { TerminalService } from "../terminal/terminal.service";
import { VaultSkillsService } from "./vault-skills.service";
import { WorkspaceService } from "./workspace.service";

describe("VaultSkillsService", () => {
  const vaultRoot = signal<string | null>("/v");
  const openPreset = vi.fn();
  let supported = true;

  beforeAll(() => TestBed.initTestEnvironment(BrowserTestingModule, platformBrowserTesting()));

  async function create(
    hasLock: boolean,
    lock = '{"skills":{"vault-setup":{"source":"GravionLabs/nixe"}}}',
  ) {
    vi.spyOn(backend, "isFile").mockResolvedValue(hasLock);
    vi.spyOn(backend, "readTextFile").mockResolvedValue(lock);
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      providers: [
        { provide: DialogService, useValue: dialog },
        { provide: WorkspaceService, useValue: { vaultRoot } },
        { provide: TerminalService, useValue: { supported, openPreset } },
      ],
    });
    const service = TestBed.inject(VaultSkillsService);
    const commands = TestBed.inject(CommandRegistry);
    await service.refresh();
    return { service, commands };
  }

  const offered = (commands: CommandRegistry) =>
    commands.available().some((c) => c.id === "update-vault-skills");

  let dialog: DialogFake;

  beforeEach(() => {
    dialog = new DialogFake();
    vi.restoreAllMocks();
    vaultRoot.set("/v");
    supported = true;
    openPreset.mockReset().mockResolvedValue(true);
  });

  it("offers the command when the vault has skills-lock.json", async () => {
    const { service, commands } = await create(true);
    expect(backend.isFile).toHaveBeenCalledWith("/v/skills-lock.json");
    expect(service.available()).toBe(true);
    expect(offered(commands)).toBe(true);
    expect(commands.all().find((c) => c.id === "update-vault-skills")?.title).toBe(
      "Update vault skills",
    );
  });

  it("does not offer it without skills-lock.json, without a vault or on iOS", async () => {
    const { commands, service } = await create(false);
    expect(offered(commands)).toBe(false);
    await service.update();
    expect(openPreset).not.toHaveBeenCalled();

    vaultRoot.set(null);
    await service.refresh();
    expect(service.available()).toBe(false);

    vaultRoot.set("/v");
    supported = false;
    const ios = await create(true);
    expect(ios.commands.all().some((c) => c.id === "update-vault-skills")).toBe(false);
  });

  it("opens the terminal tab with the skills update", async () => {
    const { service } = await create(true);
    await service.update();
    expect(openPreset).toHaveBeenCalledWith(SKILLS_UPDATE_PRESET, expect.any(Function));
    expect(SKILLS_UPDATE_PRESET.id).toBe("skills-update");
  });

  it("offers /vault-setup update with Claude after the update, and starts it on yes", async () => {
    const { service } = await create(true);
    await service.update();
    const onExit = openPreset.mock.calls[0][1] as () => void;

    dialog.yes = true;
    onExit();
    await vi.waitFor(() => expect(openPreset).toHaveBeenCalledWith(VAULT_SETUP_PRESET));
    expect(dialog.asked[0]!.message).toContain("/vault-setup update");
  });

  it("starts nothing when the offer is declined", async () => {
    const { service } = await create(true);
    await service.update();
    const onExit = openPreset.mock.calls[0][1] as () => void;
    dialog.yes = false;
    onExit();
    await vi.waitFor(() => expect(dialog.asked).not.toEqual([]));
    expect(openPreset).toHaveBeenCalledTimes(1);
  });

  const OLD = '{"skills":{"vault-setup":{"source":"GravionLabs/skills"},"x":{"source":"a/b"}}}';

  it("a lock of the new source runs the update as today", async () => {
    const { service } = await create(true);
    expect(service.moved()).toBe(false);
  });

  it("a lock of the old source installs vault-setup from nixe and names the move", async () => {
    const { service } = await create(true, OLD);
    expect(service.moved()).toBe(true);
    await service.update();
    expect(openPreset).toHaveBeenCalledWith(VAULT_SETUP_INSTALL_PRESET, expect.any(Function));
    expect(VAULT_SETUP_INSTALL_PRESET.id).toBe("vault-setup-install");
    const onExit = openPreset.mock.calls[0][1] as () => void;
    dialog.yes = true;
    onExit();
    await vi.waitFor(() => expect(openPreset).toHaveBeenCalledWith(VAULT_SETUP_PRESET));
    expect(dialog.asked[0]!.message).toContain("moved");
    expect(dialog.asked[0]!.message).toContain("/vault-setup update");
  });

  it("ignores an old source of a non-vault skill and an unreadable lock", async () => {
    const other = await create(true, '{"skills":{"pdf":{"source":"GravionLabs/skills"}}}');
    expect(other.service.moved()).toBe(false);
    const bad = await create(true, "not json");
    expect(bad.service.moved()).toBe(false);
  });
});
