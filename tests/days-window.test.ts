// Batch 12, item 6, in the window: the day boxes and quick add read the new
// ways to type a day (src/days.ts), a word it can't read gets the hint with
// one of them in it, and "12/1" reads in the order the Mac's region writes
// it, whatever the window's language (review B12-R3): on a UK region it is
// January 12. The window stays hidden, on a throwaway data folder.
import test, { type TestContext } from "node:test";
import assert from "node:assert/strict";
import { _electron, type Page } from "playwright-core";
import { dayFromWords } from "../src/days.ts";
import { dayLabel } from "../src/renderer/edit/days.ts";
import { addDays } from "../src/store/index.ts";
import { openTestStore } from "./helpers/connector-client.ts";
import { childEnv, removeQuietly, scratchFolder } from "./helpers/scratch.ts";
import { ELECTRON, eventually, launchApp, ONE_SCALE, OVERLAY_SCROLL_BARS, ROOT } from "./helpers/window.ts";
import { CLI, command, openTask, rowShown, storeHas, TODAY } from "./window-edit-helpers.ts";

/** Under the test runner only: stands in for the Mac's region (src/main/ipc.ts). */
const REGION_ENV = "TASKS_TEST_REGION";

/** Type a day in a box of the open task, and leave it with Return. */
async function typeDay(page: Page, label: string, words: string): Promise<void> {
  const box = page.locator("#detail-fields").getByLabel(label, { exact: true });
  await box.click();
  await box.fill(words);
  await box.press("Enter");
}

test("Due and Defer until read next tue, in 3 days, next month and 12/1; a word it can't read gets the hint, naming one of them", async (t) => {
  let id = 0;
  const { page, store } = await launchApp(t, {
    prepare: (s) => {
      s.addTask(CLI, { title: "Call the bank", due: TODAY });
      id = s.addTask(CLI, { title: "Renew passports", due: TODAY }).id;
    },
  });
  await openTask(page, id);
  // The Mac's region, as the window is given it and reads a day in it.
  const region = await page.evaluate(async () => (await window.tasks.view({ tab: "done" })).region);
  for (const words of ["in 3 days", "next tue", "next month", "in 2 weeks", "12/1"]) {
    const day = dayFromWords(words, TODAY, region)!;
    await typeDay(page, "Due", words);
    await storeHas(store, id, (x) => x.due === day, `Due from "${words}"`);
    // Shown as the window writes a day, once left.
    await page.locator("#detail-fields .edit-title").focus();
    await eventually(async () => (await page.locator("#detail-fields").getByLabel("Due", { exact: true }).inputValue()) === dayLabel(day, TODAY), 5_000, `"${words}" shown as ${dayLabel(day, TODAY)}`);
  }
  await typeDay(page, "Defer until", "in 3 days");
  await storeHas(store, id, (x) => x.deferUntil === addDays(TODAY, 3), "Defer until from in 3 days");

  await typeDay(page, "Due", "in a fortnight");
  const line = page.locator("#detail-fields .edit-field-due .edit-day-bad");
  await eventually(async () => (await line.isVisible()) && (await line.textContent()) === "Not a day. Try fri.", 5_000, "the hint under Due");
  const tip = await page.locator("#detail-fields").getByLabel("Due", { exact: true }).getAttribute("title");
  assert.ok(tip?.includes("in 3 days") && tip.includes("next tue") && tip.includes("12/1"), `the box's tooltip names the new forms: ${tip}`);
});

test("quick add reads in 2 weeks at the end of a title, shows it before adding, and keeps a title about next week whole", async (t) => {
  const { app, page, store } = await launchApp(t, { prepare: (s) => void s.addTask(CLI, { title: "Call the bank", due: TODAY }) });
  await rowShown(page, 1);
  await command(app, "quick-add");
  const input = page.locator(".quick-add-input");
  await input.fill("Renew the lease in 2 weeks");
  const due = addDays(TODAY, 14);
  const hint = page.locator(".quick-add-hint");
  await eventually(async () => (await hint.isVisible()) && ((await hint.textContent()) ?? "").includes(dayLabel(due, TODAY).replace(/^\w+, /, "")), 5_000, "the hint with the day");
  assert.match((await page.locator(".quick-add-keep").getAttribute("title")) ?? "", /Keep "in 2 weeks"/);
  await input.press("Enter");
  await storeHas(store, 2, (x) => x.title === "Renew the lease" && x.due === due, "added with its due day");

  // About next week, not due then: added whole, with no day.
  await input.fill("Plan meals for next week");
  await eventually(async () => !(await hint.isVisible()), 5_000, "no hint");
  await input.press("Enter");
  await storeHas(store, 3, (x) => x.title === "Plan meals for next week" && x.due === null, "added whole");
});

/** The app hidden, its window in `language`, on a Mac whose region is `region` (given by the test's stand-in for it). */
async function launchIn(t: TestContext, language: string, region: string | null) {
  const folder = scratchFolder(t);
  const store = openTestStore(t, folder);
  const id = store.addTask(CLI, { title: "Renew passports", due: TODAY }).id;
  store.addTask(CLI, { title: "Call the bank", due: TODAY });
  // Electron's own switch sets the window's language; the region is the Mac's, which a hidden run can't change.
  const app = await _electron.launch({
    executablePath: ELECTRON,
    args: [ONE_SCALE, `--lang=${language}`, ROOT, ...OVERLAY_SCROLL_BARS],
    env: { ...childEnv(folder), TASKS_HIDDEN: "1", ...(region === null ? {} : { [REGION_ENV]: region }) } as Record<string, string>,
    timeout: 30_000,
  });
  t.after(async () => {
    await app.close().catch(() => undefined);
    removeQuietly(folder);
  });
  const page = await app.firstWindow();
  await page.waitForLoadState("domcontentloaded");
  assert.equal(await page.evaluate(() => Intl.DateTimeFormat().resolvedOptions().locale), language, "the window's language");
  return { app, page, store, id };
}

test("12/1 reads in the order the Mac's region writes it, not its language: a UK region on a US language reads 1/12 as December 1", async (t) => {
  const { app, page, store, id } = await launchIn(t, "en-US", "en-GB");
  await openTask(page, id);
  await typeDay(page, "Due", "1/12");
  await storeHas(store, id, (x) => x.due === dayFromWords("dec 1", TODAY), "1/12 as December 1");
  await typeDay(page, "Due", "12/1");
  await storeHas(store, id, (x) => x.due === dayFromWords("jan 12", TODAY), "12/1 as January 12");
  await typeDay(page, "Defer until", "1/12");
  await storeHas(store, id, (x) => x.deferUntil === dayFromWords("dec 1", TODAY), "Defer until 1/12 as December 1");
  // Quick add, after "by".
  await command(app, "quick-add");
  const input = page.locator(".quick-add-input");
  await input.fill("Send the forms by 1/12");
  await input.press("Enter");
  await storeHas(store, 3, (x) => x.title === "Send the forms" && x.due === dayFromWords("dec 1", TODAY), "quick add's 1/12 as December 1");
});

test("a US region on a UK language reads 12/1 as December 1; with no stand-in, the window is given the region Electron reads from the Mac", async (t) => {
  const uk = await launchIn(t, "en-GB", "en-US");
  await openTask(uk.page, uk.id);
  await typeDay(uk.page, "Due", "12/1");
  await storeHas(uk.store, uk.id, (x) => x.due === dayFromWords("dec 1", TODAY), "12/1 as December 1");

  const mac = await launchIn(t, "en-US", null);
  const given = await mac.page.evaluate(async () => (await window.tasks.view({ tab: "done" })).region);
  assert.equal(given, await mac.app.evaluate(({ app }) => app.getSystemLocale()), "the Mac's region, as Electron reads it");
});
