// "New vault" (#1088): the dialog asks for a folder and a profile, previews what is created and
// creates it through the core; on the scripted fake variant the core answers.
import { test, expect } from "./fixtures";
import { FAKE_VAULT } from "./fake-vault";
import { openPalette, ready, takeCalls } from "./steps";

const REPORT = [
  {
    profile: "para",
    version: 1,
    language: "en",
    paths: [
      { path: "Projects/", status: "created" },
      { path: "Areas/", status: "created" },
    ],
    notices: [],
  },
];

test("a vault is created from the para profile", async ({ page }) => {
  await ready(page, {
    fake: true,
    script: {
      ...FAKE_VAULT,
      vault_profiles: [
        {
          id: "para",
          version: 1,
          name: { en: "PARA", de: "PARA" },
          description: { en: "Projects, areas, resources, archive" },
          languages: ["en", "de"],
          skills: [],
        },
      ],
      vault_create_from_profiles: REPORT,
      vault_init_git: "abc123",
    },
  });
  await page.evaluate(() => {
    window.__demoDialog = { open: "/fake/New" };
  });
  await openPalette(page);
  await page.getByRole("combobox").fill(">New vault");
  await page.getByRole("option", { name: /New vault/ }).click();
  const dialog = page.getByRole("dialog", { name: "New vault" });
  await dialog.getByRole("button", { name: "Choose folder…" }).click();
  await expect(dialog.getByRole("textbox", { name: "Folder" })).toHaveValue("/fake/New");
  const create = dialog.getByRole("button", { name: "Create vault" });
  await expect(create).toBeDisabled();
  await dialog.getByRole("checkbox", { name: /PARA/ }).check();
  await expect(dialog.getByText("Projects/")).toBeVisible();
  await takeCalls(page);
  await create.click();
  await expect(dialog).toBeHidden();
  await expect
    .poll(async () =>
      (await takeCalls(page, "vault_create_from_profiles")).map((c) => c.args?.["dryRun"]),
    )
    .toEqual([false]);
});
