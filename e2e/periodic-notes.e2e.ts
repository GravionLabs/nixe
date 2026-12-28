// The notes of this week and this month (#2111), on the demo vault.
import { test, expect } from "./fixtures";
import { openNote, openPalette, ready, takeCalls } from "./steps";

for (const [command, name] of [
  ["Open this week's note", /^\/.*\/Daily\/\d{4}-W\d{2}\.md$/],
  ["Open this month's note", /^\/.*\/Daily\/\d{4}-\d{2}\.md$/],
] as const) {
  test(`${command} creates the note once and opens it again`, async ({ page }) => {
    await ready(page);
    const run = async () => {
      await openPalette(page);
      await page.getByRole("combobox").fill(command);
      await page.getByRole("option", { name: command }).click();
    };
    const path = page.getByRole("navigation", { name: "Path of the note" });
    await takeCalls(page);
    await run();
    await expect(path).toContainText(/\d{4}-/);
    const created = await takeCalls(page, "create_file");
    expect(created.map((call) => call.args?.["path"])).toEqual([expect.stringMatching(name)]);
    const shown = await path.innerText();

    await openNote(page, "Home.md");
    await expect(path).toContainText("Home");
    await run();
    await expect.poll(() => path.innerText()).toBe(shown);
    expect(await takeCalls(page, "create_file")).toEqual([]);
  });
}
