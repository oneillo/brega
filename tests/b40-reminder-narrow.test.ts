// Batch 40, B40-9: in the narrowest list (under 360 pixels, the smallest
// window with a reminder open), a waiting reminder's day sat at a different
// place on each row: it wrapped to a line of its own as a box as wide as the
// widest day in Review, with its words at that box's right. Now, there, each
// waiting reminder has one shape: For Reminders and its list on the line
// under the title, then its day (after "Time passed", when its time went by)
// on a line of its own, starting where the title starts and as wide as its
// words. Wider, Review keeps its days in one column at the right.
// The real app, hidden, on a throwaway data folder with the stand-in for
// Reminders (nothing reaches Apple Reminders, nothing takes the Mac's focus).
import test from "node:test";
import assert from "node:assert/strict";
import type { ElectronApplication, Page } from "playwright-core";
import { addDays, today as todayOf, type Actor } from "../src/store/index.ts";
import { launchWithReminders, unwatchedRunOn, waitingReminder } from "./helpers/waiting-reminders.ts";
import { firstDrawn, waitForScreen } from "./window-lists-screen.ts";

const TODAY = todayOf(new Date());

async function size(app: ElectronApplication, page: Page, width: number, height: number) {
  await app.evaluate(({ BrowserWindow }, [w, h]) => BrowserWindow.getAllWindows()[0]!.setContentSize(w!, h!), [width, height]);
  await page.waitForFunction((w) => document.body.clientWidth === w, width);
  await page.evaluate(() => new Promise(requestAnimationFrame));
}

/** Where each waiting reminder's parts sit, in pixels. */
const looks = (page: Page) =>
  page.evaluate(() =>
    [...document.querySelectorAll<HTMLElement>("#view section.group[data-group='waiting'] .row[data-reminder-id]")].map((row) => {
      const box = (selector: string) => row.querySelector(selector)?.getBoundingClientRect() ?? null;
      const day = row.querySelector<HTMLElement>(".row-due")!;
      const words = document.createRange();
      words.selectNodeContents(day);
      return {
        title: row.querySelector(".row-title")!.textContent!,
        titleLeft: box(".row-title")!.left,
        listLeft: box(".row-list")!.left,
        listTop: box(".row-list")!.top,
        tagLeft: box(".row-for-reminders")!.left,
        passed: box(".row-passed"),
        day: day.getBoundingClientRect(),
        dayWords: words.getBoundingClientRect().width,
        lineRight: box(".row-main")!.right,
        list: document.getElementById("view")!.clientWidth,
      };
    }),
  );

test("in the narrowest list, each waiting reminder's day is on a line of its own, starting where the title starts and as wide as its words; wider, at the right", async (t) => {
  let run: Actor | null = null;
  let cake = 0;
  const { app, page } = await launchWithReminders(t, {
    prepare: (store) => void (run = unwatchedRunOn(store, "Plan the family week")),
    reminders: async (store) => {
      await waitingReminder(store, run!, "shared", { title: "Pool closes early on Friday", day: addDays(TODAY, 4) });
      await waitingReminder(store, run!, "personal", { title: "Take the bins out", day: addDays(TODAY, -1), time: "08:00" });
      cake = (await waitingReminder(store, run!, "personal", { title: "Pick up the birthday cake", day: addDays(TODAY, 1), time: "17:00" })).id;
    },
  });
  await firstDrawn(page);
  await page.click(".tab[data-tab='review']");
  await waitForScreen(page, (s) => s.tab === "review", "Review");
  await page.waitForSelector(".row[data-reminder-id] .row-due");

  // Wide: the days in one column at the right (Batch 25, F-14), as before.
  const wide = await looks(page);
  assert.equal(wide.length, 3);
  for (const row of wide) assert.ok(Math.abs(row.day.right - row.lineRight) < 1, `${row.title}: its day at the right in a wide list`);

  // The smallest window, a reminder open: the list at its narrowest.
  await size(app, page, 560, 400);
  await page.click(`.row[data-reminder-id='${cake}'] .row-title`);
  await page.waitForSelector("#detail-reminder .reminder-open");
  await page.evaluate(() => new Promise(requestAnimationFrame));
  const narrow = await looks(page);
  assert.ok(narrow[0]!.list < 360, `the list is under 360 pixels (${narrow[0]!.list})`);
  for (const row of narrow) {
    assert.ok(Math.abs(row.tagLeft - row.titleLeft) < 0.5, `${row.title}: For Reminders starts where the title starts`);
    assert.ok(row.day.top > row.listTop + 10, `${row.title}: its day is on a line under its list's name`);
    const first = row.passed ?? row.day;
    assert.ok(Math.abs(first.left - row.titleLeft) < 0.5, `${row.title}: its day's line starts where the title starts (${first.left} against ${row.titleLeft})`);
    assert.ok(Math.abs(row.day.width - row.dayWords) < 1, `${row.title}: its day is as wide as its words (${row.day.width} against ${row.dayWords})`);
    if (row.passed) assert.ok(Math.abs(row.passed.top - row.day.top) < 1, `${row.title}: "Time passed" is on its day's line`);
    // The day 8 pixels under the line of its list's name, as in the opened reminder: no more.
    assert.ok(row.day.top - row.listTop <= 26, `${row.title}: no empty line between its list's name and its day (${row.day.top - row.listTop})`);
  }
});
