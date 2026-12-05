// Batch 26, A-8 (S-13): Repeat set to every week in the window starts with
// one day picked, and saved: the weekday of the task's due day, or today's
// when it has none (before, no day was picked, and nothing said which
// weekday it came back on). Nothing else in Repeat changes: a weekly rule
// with no day, set another way, still shows none. In the real app with its
// window hidden, on a throwaway folder.
import test from "node:test";
import assert from "node:assert/strict";
import type { Page } from "playwright-core";
import { weekdayOf } from "../src/days.ts";
import { addDays, WEEKDAYS, type Day, type Weekday } from "../src/store/index.ts";
import { launchApp } from "./helpers/window.ts";
import { CLI, findAndOpen, storeHas, TODAY } from "./window-edit-helpers.ts";
import { firstDrawn } from "./window-lists-screen.ts";

/** The day's weekday, as a rule names it. */
const weekdayName = (day: Day): Weekday => WEEKDAYS[(weekdayOf(day) + 6) % 7]!;

/** The first day from tomorrow on that is a Thursday. */
const THURSDAY = [1, 2, 3, 4, 5, 6, 7].map((n) => addDays(TODAY, n)).find((d) => weekdayName(d) === "thu")!;

/** The week's day buttons that show pressed, each drawn in the accent and inside Repeat's column. */
const pressed = (page: Page) =>
  page.evaluate(() => {
    const probe = document.createElement("div");
    probe.style.background = "var(--accent)";
    document.body.append(probe);
    const accent = getComputedStyle(probe).backgroundColor;
    probe.remove();
    const column = document.querySelector("#detail-fields .edit-field-repeat")!.getBoundingClientRect();
    return [...document.querySelectorAll<HTMLElement>("#detail-fields .edit-repeat-day[aria-pressed='true']")].map((b) => {
      const r = b.getBoundingClientRect();
      return { day: b.dataset.weekday, accent: getComputedStyle(b).backgroundColor === accent, inside: r.left >= column.left - 0.5 && r.right <= column.right + 0.5 && r.width > 0 };
    });
  });

test("A-8: every week starts on the due day's weekday, or today's with no due day, saved; a weekly rule with no day set elsewhere is shown as it is", async (t) => {
  const ids: Record<string, number> = {};
  const { page, store } = await launchApp(t, {
    prepare: (s) => {
      ids.due = s.addTask(CLI, { title: "Water the plants", due: THURSDAY }).id;
      ids.none = s.addTask(CLI, { title: "Call grandma" }).id;
      ids.elsewhere = s.addTask(CLI, { title: "Take out the bins", due: THURSDAY, repeat: { every: "week", interval: 1, weekdays: null } }).id;
    },
  });
  await firstDrawn(page);
  const repeat = page.locator("#detail-fields").getByLabel("Repeat");

  // Due on a Thursday: Thursday, pressed and saved.
  await findAndOpen(page, "plants", ids.due!);
  await repeat.selectOption("week");
  const weekly = await storeHas(store, ids.due!, (x) => x.repeat?.every === "week", "every week");
  assert.deepEqual(weekly.repeat, { every: "week", interval: 1, weekdays: ["thu"] });
  for (const scheme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme: scheme });
    assert.deepEqual(await pressed(page), [{ day: "thu", accent: true, inside: true }], scheme);
  }
  await page.emulateMedia({ colorScheme: "light" });

  // Another unit and back: the due day's weekday again.
  await repeat.selectOption("month");
  await storeHas(store, ids.due!, (x) => x.repeat?.every === "month", "every month");
  await repeat.selectOption("week");
  const again = await storeHas(store, ids.due!, (x) => x.repeat?.every === "week", "every week again");
  assert.deepEqual(again.repeat?.weekdays, ["thu"]);

  // Its day unticked: once a week, as before, with no day pressed.
  await page.locator('#detail-fields .edit-repeat-day[data-weekday="thu"]').click();
  await storeHas(store, ids.due!, (x) => x.repeat?.weekdays === null, "once a week, no day");
  assert.deepEqual(await pressed(page), []);

  // No due day: today's weekday.
  await findAndOpen(page, "grandma", ids.none!);
  await repeat.selectOption("week");
  const today = await storeHas(store, ids.none!, (x) => x.repeat?.every === "week", "every week, no due day");
  assert.deepEqual(today.repeat?.weekdays, [weekdayName(TODAY)]);
  assert.deepEqual((await pressed(page)).map((p) => p.day), [weekdayName(TODAY)]);

  // Set another way, with no day: shown as it is, nothing saved.
  await findAndOpen(page, "bins", ids.elsewhere!);
  assert.deepEqual(await pressed(page), []);
  assert.equal(store.getTask(CLI, ids.elsewhere!).repeat?.weekdays, null);
});
