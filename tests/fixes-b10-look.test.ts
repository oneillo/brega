// Batch 10's review, what the window shows:
// - R-5: a day it couldn't read stops being marked once the day is set
//   another way (Tomorrow, an agent).
// - R-7: the list has room at its end, so its last row can be scrolled clear
//   of a notice that stays; a later change that works clears a failure.
// - R-9: Defer until on a done task is drawn greyed, box and all, in light
//   and dark.
// - R-11: the first run's words don't say "above".
// - R-12: quick add's hint is one line, level with the words typed, never
//   higher than the boxes' top edge; on a fixed day, for a day within the
//   week and one a week out.
// - F-3: the heading lit for a task added out of sight is brought into view.
// The real app, hidden, on a throwaway folder; it never takes the Mac's focus.
import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import type { ElectronApplication, Page } from "playwright-core";
import { TEST_ONLY } from "../src/test-settings.ts";
import { dayFromWords, dayLabel, readQuickAdd } from "../src/renderer/edit/days.ts";
import { firstRunWords } from "../src/renderer/lists/words.ts";
import { addDays, type Store } from "../src/store/index.ts";
import { FILE_STAYED_BUSY } from "../src/window/words.ts";
import { eventually, launchApp } from "./helpers/window.ts";
import { CLI, notice, noticeSays, openTask, rowOf, rowShown, storeHas, TODAY, TOMORROW } from "./window-edit-helpers.ts";

async function size(app: ElectronApplication, page: Page, width: number, height = 640) {
  await app.evaluate(({ BrowserWindow }, [w, h]) => BrowserWindow.getAllWindows()[0]!.setContentSize(w!, h!), [width, height]);
  await page.waitForFunction(([w, h]) => document.body.clientWidth === w && document.body.clientHeight === h, [width, height]);
  await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
}

const boxOf = (page: Page, selector: string) =>
  page.evaluate((s) => {
    const r = document.querySelector<HTMLElement>(s)!.getBoundingClientRect();
    return { left: r.left, top: r.top, right: r.right, bottom: r.bottom, height: r.height };
  }, selector);

/** Fifteen tasks due today (the newest seven shown, T-15 first), then T-16 due tomorrow. */
const longToday = (store: Store) => {
  for (let i = 1; i <= 15; i += 1) store.addTask(CLI, { title: `Errand number ${i}`, due: TODAY });
  store.addTask(CLI, { title: "Pick up the dry cleaning", due: TOMORROW });
};

test("R-11: the first run says where to type without saying above", () => {
  assert.equal(firstRunWords("Control-Option-Space"), "No tasks yet. Type one in Add a task, or press Control-Option-Space from any app.");
});

test("R-5: a day it couldn't read stops being marked once the day is set another way, by Tomorrow or by an agent", async (t) => {
  const { page, store } = await launchApp(t, { prepare: (s) => void s.addTask(CLI, { title: "Plan the trip", due: TODAY }) });
  await openTask(page, 1);
  const box = (label: string) => page.locator(`#detail-fields .edit-day[aria-label="${label}"]`);
  const marked = (label: string) => box(label).evaluate((el) => el.getAttribute("aria-invalid") === "true" && !el.closest(".edit-field")!.querySelector<HTMLElement>(".edit-day-bad")!.hidden);

  await box("Defer until").fill("someday soon");
  await box("Defer until").press("Tab");
  await eventually(() => marked("Defer until"), 5_000, "Defer until marked");
  await page.click("#detail-fields .edit-defer-to >> text=Tomorrow");
  await storeHas(store, 1, (x) => x.deferUntil === TOMORROW, "deferred until tomorrow");
  await eventually(async () => (await box("Defer until").inputValue()) === dayLabel(TOMORROW, TODAY), 5_000, "the box to show tomorrow");
  assert.equal(await marked("Defer until"), false, "no longer marked");

  await box("Due").fill("whenever");
  await box("Due").press("Tab");
  await eventually(() => marked("Due"), 5_000, "Due marked");
  const later = addDays(TODAY, 5);
  store.updateTask(CLI, 1, { due: later });
  await eventually(async () => (await box("Due").inputValue()) === dayLabel(later, TODAY), 5_000, "the box to show the day set elsewhere");
  assert.equal(await marked("Due"), false, "no longer marked");
});

// R-9 asked that Defer until on a done task not look as if it can be typed
// in. Since Batch 26 (S-18) no day box is drawn on a done task at all: Due,
// the one it held, is plain words in the words' colour (before, Defer until
// was a greyed box beside an open Due).
test("R-9: no day box on a done task looks as if it can be typed in: none is drawn, and Due is plain words, light and dark", async (t) => {
  const { page } = await launchApp(t, {
    prepare: (s) => {
      const id = s.addTask(CLI, { title: "Pay the electricity bill", due: TODAY }).id;
      s.finishTask(CLI, id);
    },
  });
  await page.click(".tab[data-tab='done']");
  await openTask(page, 1);
  for (const scheme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme: scheme });
    const look = await page.evaluate(() => {
      const shown = (el: Element) => el.getClientRects().length > 0;
      const probe = document.createElement("div");
      probe.style.color = "var(--ink)";
      document.body.append(probe);
      const ink = getComputedStyle(probe).color;
      probe.remove();
      const fact = document.querySelector<HTMLElement>("#detail-fields .edit-field-due .edit-fact")!;
      return {
        boxes: [...document.querySelectorAll("#detail-fields .edit-day")].filter(shown).length,
        due: shown(fact) && getComputedStyle(fact).color === ink,
      };
    });
    assert.deepEqual(look, { boxes: 0, due: true }, scheme);
  }
});

test("R-7: while a failure shows, the list's last row can be scrolled clear of it, and a later change that works clears it", async (t) => {
  const { app, page, store } = await launchApp(t, { env: { [TEST_ONLY.giveUpMs]: "400" }, prepare: longToday });
  await rowShown(page, 15);
  await size(app, page, 560, 400);
  await page.click(".group[data-group='today'] .group-more");
  await rowShown(page, 1);
  const busy = new DatabaseSync(store.file);
  t.after(() => busy.isOpen && busy.close());
  busy.exec("BEGIN IMMEDIATE");
  await rowOf(page, 15).locator(".row-done").click();
  await noticeSays(page, FILE_STAYED_BUSY);
  busy.exec("ROLLBACK");
  busy.close();
  await eventually(() => rowOf(page, 15).locator(".row-done").evaluate((el) => !(el as HTMLInputElement).checked), 5_000, "the tick not made");
  const clear = await page.evaluate(() => {
    const view = document.getElementById("view")!;
    view.scrollTop = view.scrollHeight;
    // The last thing in the list: here the closed Tomorrow's heading, under Today's rows and its Show fewer.
    const last = Math.max(...[...view.querySelectorAll<HTMLElement>(".row, button")].map((el) => el.getBoundingClientRect().bottom));
    const notice = document.getElementById("notice")!.getBoundingClientRect();
    return { last, notice: notice.top };
  });
  assert.ok(clear.last <= clear.notice, `the list's last row or button (to ${clear.last}) is clear of the notice (from ${clear.notice})`);

  // A later change that works and says nothing (a title): the failure goes.
  await openTask(page, 14);
  const title = page.locator("#detail-fields .edit-title");
  await title.fill("Errand number 14, the shoes");
  await title.press("Enter");
  await storeHas(store, 14, (x) => x.title === "Errand number 14, the shoes", "the rename");
  await eventually(async () => (await notice(page)) === "", 5_000, "the failure to go");
});

// The window's day is fixed (TASKS_TEST_NOW), so the hint's words don't change with the day the test runs.
// Measured at 560 (2026-12-04): the hint has 155 px beside Add a task's least 140, and "Due Fri, Dec 4 · Keep
// "fri"" takes 152, while "Due Fri, Dec 11 · Keep "fri"" takes 156 and wider days ("Due Wed, Dec 30 · Keep "wed"")
// take up to 181: those go on two lines, the day over the link, nothing cut (Batch 25's R-4, b25-details-add).
for (const [name, now, due, oneLineAt560] of [
  ["a day within the week", "2026-12-03T09:00", "2026-12-04", true],
  ["a day a week out", "2026-12-04T09:00", "2026-12-11", false],
] as const) {
  test(`R-12: quick add's hint is one line, level with the words typed, in shorter words where the room is short: ${name}`, async (t) => {
    const today = now.slice(0, 10);
    const { app, page } = await launchApp(t, { env: { TASKS_TEST_NOW: now }, prepare: (s) => void s.addTask(CLI, { title: "Call the bank", due: today }) });
    await rowShown(page, 1);
    const input = page.locator(".quick-add-input");
    assert.equal(readQuickAdd("Call the plumber fri", today)!.due, due, "fri: the next Friday after today");
    const label = `Due ${dayLabel(due, today)}`;
    // Batch 25, F-6: "Due", the day in the Due box's form, and the words read, at every width, whole.
    for (const [width, keeps] of [
      [900, ['Keep "fri" in the title']],
      [560, oneLineAt560 ? ['Keep "fri"'] : ['Keep "fri"', 'Keep "fri" in the title']],
    ] as const) {
      await size(app, page, width);
      await input.focus();
      await input.fill("Call the plumber fri");
      await page.waitForSelector(".quick-add-hint:not([hidden])");
      const hint = await boxOf(page, ".quick-add-hint");
      const box = await boxOf(page, ".quick-add-input");
      const bar = await boxOf(page, "#top");
      const oneLine = width === 900 || oneLineAt560;
      if (oneLine) {
        assert.ok(hint.top >= box.top, `${width}: the hint (from ${hint.top}) is no higher than the box's top (${box.top})`);
        assert.equal(hint.height, 16, `${width}: one line`);
      } else {
        // Two lines, the day over the link (R-4), inside the bar.
        assert.equal(hint.height, 32, `${width}: two lines`);
        assert.ok(hint.top >= bar.top && hint.bottom <= bar.bottom, `${width}: inside the bar`);
      }
      assert.ok(Math.abs((hint.top + hint.bottom) / 2 - (box.top + box.bottom) / 2) <= 1, `${width}: level with the words typed`);
      const said = await page.evaluate(() => ({
        said: document.querySelector(".quick-add-said")!.textContent,
        keep: document.querySelector(".quick-add-keep")!.textContent!,
        tip: (document.querySelector(".quick-add-keep") as HTMLElement).title,
        cut: [...document.querySelectorAll<HTMLElement>(".quick-add-hint > *")].filter((el) => el.scrollWidth > el.clientWidth).length,
      }));
      assert.equal(said.said, label, `${width}: Due and the day, whole`);
      assert.ok((keeps as readonly string[]).includes(said.keep), `${width}: the words read, whole: ${said.keep}`);
      assert.equal(said.tip, 'Keep "fri" in the title', `${width}: the link's whole words in its tooltip`);
      assert.equal(said.cut, 0, `${width}: nothing cut`);
      await input.fill("");
    }
  });
}

test("F-3: the heading lit for a task added out of sight is brought into view, clear of the notice", async (t) => {
  const { app, page, store } = await launchApp(t, { prepare: longToday });
  await rowShown(page, 15);
  await size(app, page, 560, 400);
  await page.evaluate(() => (document.getElementById("view")!.scrollTop = 0));
  const day = addDays(TODAY, 20);
  assert.equal(dayFromWords(day, TODAY), day);
  const input = page.locator(".quick-add-input");
  await input.fill(`Call the plumber ${day}`);
  await input.press("Enter");
  await storeHas(store, 17, (x) => x.due === day, "the task added");
  const upcoming = page.locator("section.group[data-group='upcoming']");
  await eventually(() => upcoming.evaluate((s) => s.classList.contains("lit")), 2_000, "Upcoming lit");
  const seen = await page.evaluate(() => {
    const heading = document.querySelector("section.group[data-group='upcoming'] .group-heading")!.getBoundingClientRect();
    const view = document.getElementById("view")!.getBoundingClientRect();
    const notice = document.getElementById("notice")!.getBoundingClientRect();
    return { top: heading.top, bottom: heading.bottom, viewTop: view.top, noticeTop: notice.top };
  });
  assert.ok(seen.top >= seen.viewTop && seen.bottom <= seen.noticeTop, `the heading (${seen.top} to ${seen.bottom}) is in view, above the notice (${seen.noticeTop})`);
});
