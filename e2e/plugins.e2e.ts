// Run a real Obsidian plugin in the demo build (#1661): enable Number Headings in the settings, run
// its command and disable it. The demo has no `nixe-plugin` protocol, so the test answers its URL as
// the core does; the app loads the code with a `<script>` element, as on the desktop.
import { readFileSync } from "node:fs";
import type { Page } from "@playwright/test";

import { PLUGIN_CODE_HANDOVER, PLUGIN_CODE_PARAMETERS } from "../src/app/core/plugins/plugin-code";
import { test, expect } from "./fixtures";
import { openNote, openPalette, ready } from "./steps";

const ID = "number-headings-obsidian";
const COMMAND = "Number Headings: Number all headings in document, Other";

/** `main.js` of the released build, wrapped as `wrap` of `src-tauri/src/plugins/code.rs` does. */
async function servePlugin(page: Page) {
  const main = readFileSync(`fixtures/plugins/${ID}/main.js`, "utf8");
  const body = `globalThis.${PLUGIN_CODE_HANDOVER}(${JSON.stringify(ID)}, function (${PLUGIN_CODE_PARAMETERS.join(", ")}) {${main}\n});\n`;
  await page.route(`**/demo-nixe-plugin/${ID}`, (route) =>
    route.fulfill({
      contentType: "text/javascript",
      headers: { "Access-Control-Allow-Origin": "*" },
      body,
    }),
  );
}

/** Opens the settings on Vault → Plugins and returns the switch of Number Headings. */
async function pluginSwitch(page: Page) {
  await page.keyboard.press("ControlOrMeta+,");
  const region = page.getByRole("region", { name: "Settings" });
  await region
    .getByRole("tree", { name: "Settings" })
    .getByRole("treeitem", { name: "Plugins", exact: true, level: 2 })
    .click();
  return region.getByRole("switch", { name: "Number Headings" });
}

/** The entry of the plugin's command in the palette, with the note `Ideas.md` in front. */
async function paletteCommand(page: Page) {
  await openNote(page, "Ideas.md");
  await openPalette(page);
  await page.getByRole("combobox").fill(">Number all headings in document");
  return page.getByRole("option", { name: COMMAND, exact: true });
}

test("Number Headings runs its command while it is enabled", async ({ page }) => {
  await servePlugin(page);
  await ready(page);
  const toggle = await pluginSwitch(page);
  await toggle.click();
  await page.getByRole("button", { name: "Enable", exact: true }).click();
  await expect(toggle).toBeChecked();

  await (await paletteCommand(page)).click();
  const editor = page.locator(".cm-content");
  await expect(editor).toContainText(/1(\.1)?\.? Writing/);

  await (await pluginSwitch(page)).click();
  await expect(await pluginSwitch(page)).not.toBeChecked();
  await expect(await paletteCommand(page)).toHaveCount(0);
});
