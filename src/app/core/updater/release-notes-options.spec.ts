// @vitest-environment jsdom
import "@angular/compiler";
import { signal } from "@angular/core";
import { TestBed } from "@angular/core/testing";
import {
  HX_RELEASE_NOTES_BACKEND,
  HxReleaseNotesService,
  provideHxAppInfo,
} from "@gravionlabs/helix-app";
import { HxMessageService } from "@gravionlabs/helix-ui";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { OpenerFake } from "../../../testing/dialog-fake";
import { OpenerService } from "../dialog/opener.service";
import { SettingsService } from "../settings/settings.service";
import { AppActionsService } from "../shell/app-actions.service";
import { provideReleaseNotes, RELEASES_URL } from "./release-notes-options";

describe("the release notes with the view of helix (#2212)", () => {
  const add = vi.fn();
  const list = vi.fn();
  const lastSeenVersion = signal("");
  let opener: OpenerFake;

  beforeEach(() => {
    add.mockReset();
    list.mockReset().mockResolvedValue([{ version: "1.3.0", notes: "- new" }]);
    lastSeenVersion.set("");
    opener = new OpenerFake();
  });

  /** One start of the app in `version`. */
  async function start(version: string): Promise<HxReleaseNotesService> {
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      providers: [
        provideHxAppInfo({ version }),
        provideReleaseNotes(),
        { provide: HX_RELEASE_NOTES_BACKEND, useValue: { list } },
        { provide: SettingsService, useValue: { lastSeenVersion } },
        { provide: HxMessageService, useValue: { add } },
        { provide: OpenerService, useValue: opener },
        { provide: AppActionsService, useValue: { run: (action: () => unknown) => action() } },
      ],
    });
    const service = TestBed.inject(HxReleaseNotesService);
    await service.announce();
    return service;
  }

  it("stores the version of a first install and shows nothing", async () => {
    await start("1.2.0");
    expect(lastSeenVersion()).toBe("1.2.0");
    expect(add).not.toHaveBeenCalled();
  });

  it("does not announce a version already seen again", async () => {
    lastSeenVersion.set("1.3.0");
    await start("1.3.0");
    expect(add).not.toHaveBeenCalled();
    expect(lastSeenVersion()).toBe("1.3.0");
  });

  it("offers the notes since the version seen once, and asks GitHub only then", async () => {
    lastSeenVersion.set("1.2.0");
    await start("1.3.0");
    expect(add).toHaveBeenCalledOnce();
    expect(add.mock.calls[0][0]).toMatchObject({
      summary: "Nixe was updated to 1.3.0",
      action: { label: "What's new (from GitHub)" },
    });
    expect(lastSeenVersion()).toBe("1.3.0");
    expect(list).not.toHaveBeenCalled();

    add.mock.calls[0][0].action.run();
    expect(list).toHaveBeenCalledExactlyOnceWith("1.2.0");

    await start("1.3.0");
    expect(add).toHaveBeenCalledOnce();
  });

  it("names GitHub in the title and opens the releases page in the system browser", async () => {
    const service = await start("1.3.0");
    await service.show();
    TestBed.tick();
    const dialog = document.querySelector('[role="dialog"]')!;
    expect(dialog.textContent).toContain("Release notes (from GitHub)");
    expect(dialog.textContent).toContain("1.3.0");
    dialog.querySelector<HTMLElement>("button.hx-release-notes-all")!.click();
    await vi.waitFor(() => expect(opener.urls).toEqual([RELEASES_URL]));
  });
});
