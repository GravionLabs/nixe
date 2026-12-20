// The views of the phone layout among the screenshots (#402): `views.mjs` lists them with its own.
import { openFolder, openNote, ready } from "./views.mjs";

/** The window of the phone pictures: an iPhone 15, narrow enough for the phone layout. */
export const PHONE_VIEWPORT = { width: 393, height: 852 };

/** Opens the note Nixe for a phone picture. */
async function openPhoneNote(page) {
  await ready(page);
  await openFolder(page, "Projects");
  await openNote(page, "Nixe");
  await page.locator(".cm-content").waitFor();
}

/** Narrows the window to a phone: the file tree and the view modes are only there before. */
async function narrowToPhone(page) {
  await page.setViewportSize(PHONE_VIEWPORT);
  await page.locator("html.nixe-mobile app-note-bar").waitFor();
}

export const PHONE_VIEWS = [
  {
    // The note margins of the phone layout in live preview (#1401).
    name: "phone-editor",
    run: async (page) => {
      await openPhoneNote(page);
      await narrowToPhone(page);
    },
  },
  {
    name: "phone-reading",
    run: async (page) => {
      await openPhoneNote(page);
      await page
        .getByRole("group", { name: "View mode" })
        .getByRole("button", { name: "Reading" })
        .click();
      await page.locator("article.markdown-body").getByRole("heading").first().waitFor();
      await narrowToPhone(page);
    },
  },
  {
    // The note sheet of the phone layout with the links of the note (#1406).
    name: "phone-note-sheet",
    run: async (page) => {
      await openPhoneNote(page);
      await narrowToPhone(page);
      await page.locator("app-note-bar .note").click();
      const sheet = page.locator(".note-sheet");
      await sheet.getByRole("button", { name: "Links" }).click();
      await sheet.locator(".backlink-count").waitFor();
      // The slide-in of the drawer.
      await page.waitForTimeout(400);
    },
  },
  {
    // The tab overview of the phone layout, from the tab count of the note bar (#1667).
    name: "phone-tab-overview",
    run: async (page) => {
      await ready(page);
      await openFolder(page, "Projects");
      await openNote(page, "Helix");
      await openNote(page, "Nixe");
      await page.locator(".cm-content").waitFor();
      await narrowToPhone(page);
      await page.locator("app-note-bar .tabs").click();
      await page.locator(".tab-overview [hx-list-row]").nth(1).waitFor();
      // The slide-in of the drawer.
      await page.waitForTimeout(400);
    },
  },
  {
    // The drawer of the phone layout with its grouped lists and the result of a sync (#1460).
    name: "phone-drawer",
    run: async (page) => {
      await openPhoneNote(page);
      await narrowToPhone(page);
      await page.getByRole("button", { name: "Menu" }).click();
      const drawer = page.locator("app-mobile-drawer");
      await drawer.getByRole("button", { name: "Sync" }).click();
      await drawer.locator(".sync .hx-grouped-value").waitFor();
      await drawer.locator(".sync:enabled").waitFor();
      await page.waitForTimeout(400);
    },
  },
  {
    // The settings of the phone layout: the grouped list with the large title (#1460).
    name: "phone-settings",
    run: async (page) => {
      await openPhoneNote(page);
      await narrowToPhone(page);
      await page.getByRole("button", { name: "Menu" }).click();
      await page.locator("app-mobile-drawer").getByRole("button", { name: "Settings" }).click();
      await page.getByRole("region", { name: "Settings" }).locator("hx-grouped-list").waitFor();
      await page.waitForTimeout(400);
    },
  },
];
