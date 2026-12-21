// @vitest-environment jsdom
import "@angular/compiler";
import { Input } from "@angular/core";
import { clearTranslations, loadTranslations } from "@angular/localize";
import { TestBed } from "@angular/core/testing";
import { BrowserTestingModule, platformBrowserTesting } from "@angular/platform-browser/testing";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));

import { parseTranslations } from "../../core/i18n/language";
import { profileIdError } from "../../core/workspace/vault-profiles.service";
import { RepositoryReviewComponent } from "../vault-profiles/repository-review.component";
import { viewModes } from "./view-modes";

// JIT does not see signal inputs.
Input({ isSignal: true } as Input)(RepositoryReviewComponent.prototype, "review");

/**
 * Like main.ts: the modules above are evaluated first, the German translation is loaded afterwards
 * (#1634). A text built at module load would stay English.
 */
describe("texts of module tables in German", () => {
  beforeAll(() => {
    const file = resolve(__dirname, "../../../locale/messages.de.json");
    const translations = parseTranslations(JSON.parse(readFileSync(file, "utf8")));
    if (translations === null) throw new Error("messages.de.json has no translations");
    loadTranslations(translations);
    TestBed.initTestEnvironment(BrowserTestingModule, platformBrowserTesting());
  });

  afterAll(() => clearTranslations());

  it("has German view-mode labels", () => {
    expect(viewModes().map(({ id, label }) => [id, label])).toEqual([
      ["live", "Live-Vorschau"],
      ["reading", "Lesen"],
      ["source", "Quelle"],
    ]);
  });

  it("has a German message for a bad profile id", () => {
    expect(profileIdError("mine", ["mine"], [])?.message).toBe(
      "Ein mitgeliefertes Profil hat diese Id.",
    );
  });

  it("has German change labels in the repository review", () => {
    TestBed.overrideComponent(RepositoryReviewComponent, { set: { styleUrl: undefined } });
    const fixture = TestBed.createComponent(RepositoryReviewComponent);
    fixture.componentRef.setInput("review", {
      id: "r",
      commit: "c",
      confirmed: null,
      faults: [],
      profiles: [
        {
          id: "p",
          name: { en: "P" },
          change: "added",
          newPaths: [],
          newSkills: [],
          droppedSkills: [],
          texts: [],
        },
      ],
    });
    fixture.detectChanges();
    expect(document.body.textContent).toContain("P (neu)");
  });
});
