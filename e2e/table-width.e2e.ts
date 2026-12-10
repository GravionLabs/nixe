// A wide table in the live preview stays inside the editor and its cells wrap, as in reading mode (#1345).
import { test, expect } from "./fixtures";
import { FAKE_VAULT } from "./fake-vault";
import { ready } from "./steps";

const LONG =
  "Nur Titel und Kanal direkt geprüft. Laut Zusammenfassungen Dritter behandelt das etwa 3,5 h lange Video Pretraining, Supervised Finetuning und Reinforcement Learning.";

const NOTE = [
  "# Home",
  "",
  "> [!note] Kurzfassung",
  "> Ein Absatz.",
  "",
  "| Quelle | Art | Datum | Rang | h | Prüfstatus | Kernaussage |",
  "| --- | --- | --- | --- | --- | --- | --- |",
  `| Deep Dive into LLMs like ChatGPT (Andrej Karpathy) | sekundär | 2025-02 | Pflicht | 4 | teilweise gelesen | ${LONG} |`,
  "",
].join("\n");

const script = { ...FAKE_VAULT, read_text_file: NOTE, list_vault_files: ["Home.md"] };

test("a wide table and a callout fit the width of the editor", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await ready(page, { fake: true, script });
  await page.getByRole("treeitem", { name: "Home", exact: true }).click();
  await expect(page.locator(".cm-live-table")).toBeVisible();

  const sizes = await page.evaluate(() => {
    const right = (selector: string) =>
      document.querySelector(selector)!.getBoundingClientRect().right;
    const scroller = document.querySelector(".cm-scroller")!;
    return {
      scrollerRight: scroller.getBoundingClientRect().left + scroller.clientWidth,
      overflow: scroller.scrollWidth - scroller.clientWidth,
      table: right(".cm-live-table table"),
      callout: right(".cm-live-callout"),
    };
  });
  // Before the fix .cm-content kept the max-content width of the table (980 px) and ran under the edge.
  expect(sizes.overflow).toBe(0);
  expect(sizes.table).toBeLessThanOrEqual(sizes.scrollerRight);
  expect(sizes.callout).toBeLessThanOrEqual(sizes.scrollerRight);
});
