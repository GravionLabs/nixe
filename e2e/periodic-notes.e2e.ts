// The notes of this week and this month (#2111) and the way from a day to its week and month (#2113),
// on the demo vault.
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
      await page.getByRole("option", { name: new RegExp(`^${command}`) }).click();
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

test("goes from a day to its week, its month and the month before", async ({ page }) => {
  // A month before the daily note of the demo, whose monthly note is there to go back to.
  await page.clock.setFixedTime(new Date("2026-10-15T12:00:00"));
  await ready(page);
  const run = async (command: string) => {
    await openPalette(page);
    await page.getByRole("combobox").fill(command);
    await page.getByRole("option", { name: new RegExp(`^${command}`) }).click();
  };
  const path = page.getByRole("navigation", { name: "Path of the note" });
  await run("Open this month's note");
  await expect(path).toContainText("2026-10");

  // The day of the daily note the demo vault has.
  await page.clock.setFixedTime(new Date("2026-11-21T12:00:00"));
  await run("Open today's daily note");
  await expect(path).toContainText("2026-11-21");
  await run("Open the week of this note");
  await expect(path).toContainText("2026-W47");
  await run("Open the month of this note");
  await expect(path).toContainText(/2026-11(?!-)/);
  await run("Open previous daily, weekly or monthly note");
  await expect(path).toContainText("2026-10");
});
