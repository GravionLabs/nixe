// `Vault profiles…` (#1242): a built-in profile is copied from the dialog of "New vault" and the
// copy is offered there; on the scripted fake variant the core answers.
import { test, expect } from "./fixtures";
import { FAKE_VAULT } from "./fake-vault";
import { openPalette, ready, takeCalls } from "./steps";

const profile = (id: string, name: string, source: "builtin" | "own") => ({
  id,
  version: 1,
  name: { en: name },
  description: { en: "Projects, areas, resources, archive" },
  languages: ["en"],
  skills: [],
  source,
});

const PARA = profile("para", "PARA", "builtin");

test("a copied profile appears in New vault", async ({ page }) => {
  await ready(page, {
    fake: true,
    script: {
      ...FAKE_VAULT,
      vault_profiles: [PARA],
      vault_own_profiles: { folder: "/fake/data/profiles", faults: [] },
      vault_profile_repositories: [],
      vault_profile_copy: null,
    },
  });
  await openPalette(page);
  await page.getByRole("combobox").fill(">New vault");
  await page.getByRole("option", { name: /New vault/ }).click();
  const newVault = page.getByRole("dialog", { name: "New vault" });
  await newVault.getByRole("button", { name: "Vault profiles…" }).click();

  const profiles = page.getByRole("dialog", { name: "Vault profiles" });
  await profiles.getByRole("button", { name: "Copy…" }).click();
  await profiles.getByRole("textbox", { name: "Id" }).fill("para");
  await profiles.getByRole("button", { name: "Copy profile" }).click();
  await expect(profiles.getByText("A built-in profile has this id.")).toBeVisible();
  await profiles.getByRole("textbox", { name: "Id" }).fill("my-para");
  await profiles.getByRole("textbox", { name: "Name" }).fill("My PARA");
  await page.evaluate(
    (list) => window.__demo?.answer("vault_profiles", list),
    [PARA, profile("my-para", "My PARA", "own")],
  );
  await takeCalls(page);
  await profiles.getByRole("button", { name: "Copy profile" }).click();
  await expect(profiles.getByRole("button", { name: "Delete…" })).toBeVisible();
  expect((await takeCalls(page, "vault_profile_copy")).map((c) => c.args)).toEqual([
    { from: "para", id: "my-para", name: "My PARA" },
  ]);
  await profiles.getByRole("button", { name: "Close", exact: true }).last().click();
  await expect(profiles).toBeHidden();
  await expect(newVault.getByRole("checkbox", { name: /My PARA/ })).toBeVisible();
});
