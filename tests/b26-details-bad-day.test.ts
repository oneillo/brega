// Batch 26, A-4 (S-14): a day the window can't read, in the real app with
// its window hidden, on a throwaway folder:
// - its line takes a place already there, beside the box's name, so nothing
//   in the details moves when it shows (before, it took a line or two under
//   the box and pushed everything under it down);
// - leaving the task with it in a box says so, and what was typed waits in
//   its box, marked, for when the task is opened again, until it is fixed
//   or emptied (before, it was dropped without a word). It is never saved.
import test from "node:test";
import assert from "node:assert/strict";
import type { ElectronApplication, Page } from "playwright-core";
import { dayLabel } from "../src/renderer/edit/days.ts";
import { addDays, today as todayOf } from "../src/store/index.ts";
import { eventually, launchApp } from "./helpers/window.ts";
import { findAndOpen, noticeSays, openTask } from "./window-edit-helpers.ts";
import { firstDrawn } from "./window-lists-screen.ts";
import { window as YOU } from "./helpers/store-setup.ts";

const TODAY = todayOf(new Date());

async function size(app: ElectronApplication, page: Page, width: number, height: number) {
  await app.evaluate(({ BrowserWindow }, [w, h]) => BrowserWindow.getAllWindows()[0]!.setContentSize(w!, h!), [width, height]);
  await page.waitForFunction(([w, h]) => document.body.clientWidth === w && document.body.clientHeight === h, [width, height]);
  await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
}

/** Where every part of the details is: each setting, its name and controls, the notes, the facts. */
const places = (page: Page) =>
  page.evaluate(() =>
    [...document.querySelectorAll<HTMLElement>("#detail-fields .edit-field, #detail-fields .edit-label, #detail-fields .edit-day, #detail-fields select, #detail-fields .edit-notes, #detail-facts")].map((el) => {
      const r = el.getBoundingClientRect();
      return `${el.className || el.id} ${Math.round(r.left)},${Math.round(r.top)} ${Math.round(r.width)}x${Math.round(r.height)}`;
    }),
  );

/** A day box's line: its words, whether it is on its name's line and inside its setting, cut, and in the warning colour. */
function readLine(page: Page, label: string) {
  return page.evaluate((label) => {
    const field = document.querySelector<HTMLInputElement>(`#detail-fields .edit-day[aria-label="${label}"]`)!;
    const setting = field.closest(".edit-field")!;
    const line = setting.querySelector<HTMLElement>(".edit-day-bad")!;
    if (line.getClientRects().length === 0) return null;
    const name = setting.querySelector(".edit-label")!.getBoundingClientRect();
    const r = line.getBoundingClientRect();
    const cell = setting.getBoundingClientRect();
    const probe = document.createElement("div");
    probe.style.color = "var(--warning-ink)";
    document.body.append(probe);
    const warning = getComputedStyle(probe).color;
    probe.remove();
    return {
      words: line.textContent,
      byName: Math.abs(r.top - name.top) < 0.5 && r.left >= name.right && r.bottom <= field.getBoundingClientRect().top,
      inside: r.right <= cell.right + 0.5,
      whole: line.scrollWidth <= line.clientWidth + 0.5,
      warning: getComputedStyle(line).color === warning,
      invalid: field.getAttribute("aria-invalid"),
      said: field.getAttribute("aria-describedby") === line.id && line.getAttribute("role") === "alert",
    };
  }, label);
}

const LINE = { words: "Not a day. Try fri.", byName: true, inside: true, whole: true, warning: true, invalid: "true", said: true };

test("A-4: a day it can't read is said beside the box's name, and nothing in the details moves, light and dark, wide and narrow", async (t) => {
  let id = 0;
  const { app, page } = await launchApp(t, {
    prepare: (s) => {
      id = s.addTask(YOU, { title: "Renew passports", due: TODAY, notes: "Forms in the drawer." }).id;
    },
  });
  await firstDrawn(page);
  await openTask(page, id);
  for (const [width, height] of [[900, 640], [560, 640]] as const) {
    await size(app, page, width, height);
    for (const label of ["Due", "Defer until"]) {
      const field = page.locator(`#detail-fields .edit-day[aria-label="${label}"]`);
      const before = await places(page);
      await field.fill("someday soon");
      await field.press("Tab");
      const line = await eventually(() => readLine(page, label), 5_000, `the line by ${label}`);
      assert.deepEqual(line, LINE, `${width}, ${label}`);
      assert.deepEqual(await places(page), before, `${width}, ${label}: nothing moved`);
      await page.emulateMedia({ colorScheme: "dark" });
      assert.equal((await readLine(page, label))?.warning, true, `${width}, ${label}: dark`);
      await page.emulateMedia({ colorScheme: "light" });
      await field.fill("");
      await field.press("Tab");
      await eventually(async () => (await readLine(page, label)) === null, 5_000, `${label} unmarked`);
      assert.deepEqual(await places(page), before, `${width}, ${label}: back as it was`);
    }
  }
});

test("A-4: leaving a task with a day it can't read says so, and what was typed waits in its box until it is fixed or emptied", async (t) => {
  let id = 0;
  let other = 0;
  const { page, store } = await launchApp(t, {
    prepare: (s) => {
      id = s.addTask(YOU, { title: "Renew passports", due: TODAY }).id;
      other = s.addTask(YOU, { title: "Call the bank", due: TODAY }).id;
    },
  });
  await firstDrawn(page);
  await openTask(page, id);
  const before = JSON.stringify(store.getTask(YOU, id));
  const due = page.locator('#detail-fields .edit-day[aria-label="Due"]');

  // Typed and another task clicked, with the keys still in the box.
  await due.fill("someday soon");
  await page.click(`.row[data-task-id='${other}'] .row-title`);
  await page.locator(`#detail-fields .edit[data-task-id="${other}"]`).waitFor({ state: "attached" });
  await noticeSays(page, `The due day of "Renew passports" isn't changed: "someday soon" isn't a day. What you typed waits in its box.`);
  assert.equal(JSON.stringify(store.getTask(YOU, id)), before, "nothing saved");

  // Opened again: in its box, marked, with its line.
  await openTask(page, id);
  assert.equal(await due.inputValue(), "someday soon");
  assert.deepEqual(await readLine(page, "Due"), LINE);

  // Left by Escape twice (the box, then the task): said again, and still waiting.
  await due.focus();
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
  await page.locator("#detail-fields .edit").waitFor({ state: "detached" });
  await noticeSays(page, `"someday soon" isn't a day`);
  await openTask(page, id);
  assert.equal(await due.inputValue(), "someday soon");

  // Fixed: saved, and nothing waits any more.
  const tomorrow = addDays(TODAY, 1);
  await due.fill("tomorrow");
  await due.press("Tab");
  await eventually(() => store.getTask(YOU, id).due === tomorrow, 5_000, "the day saved");
  await openTask(page, other);
  await findAndOpen(page, "passports", id); // Due tomorrow now: in a group that starts closed.
  assert.equal(await due.inputValue(), dayLabel(tomorrow, TODAY));
  assert.equal(await readLine(page, "Due"), null);

  // Typed over again and put back as it was: nothing waits, and no word on leaving.
  await due.fill("whenever");
  await due.press("Tab");
  await eventually(() => readLine(page, "Due"), 5_000, "marked");
  await due.fill(dayLabel(tomorrow, TODAY));
  await due.press("Tab");
  await eventually(async () => (await readLine(page, "Due")) === null, 5_000, "unmarked");
  await page.evaluate(() => {
    const said: string[] = [];
    (window as unknown as { said: string[] }).said = said;
    const notice = document.getElementById("notice")!;
    new MutationObserver(() => said.push(notice.textContent ?? "")).observe(notice, { childList: true, subtree: true, characterData: true });
  });
  await findAndOpen(page, "bank", other);
  await page.waitForTimeout(300);
  assert.deepEqual(await page.evaluate(() => (window as unknown as { said: string[] }).said.filter((s) => s.includes("isn't a day"))), [], "nothing to say");

  // Set another way while the task wasn't open: the day it now holds shows, unmarked.
  await findAndOpen(page, "passports", id);
  await due.fill("someday soon");
  await due.press("Tab");
  await eventually(() => readLine(page, "Due"), 5_000, "marked");
  await findAndOpen(page, "bank", other);
  store.updateTask(YOU, id, { due: TODAY });
  await findAndOpen(page, "passports", id);
  assert.equal(await due.inputValue(), dayLabel(TODAY, TODAY));
  assert.equal(await readLine(page, "Due"), null);
});

test("leaving a task with both its days unread says both in one notice, and both wait in their boxes (review, R-4)", async (t) => {
  let id = 0;
  let other = 0;
  const { page, store } = await launchApp(t, {
    prepare: (s) => {
      id = s.addTask(YOU, { title: "Renew passports", due: TODAY }).id;
      other = s.addTask(YOU, { title: "Call the bank", due: TODAY }).id;
    },
  });
  await firstDrawn(page);
  await openTask(page, id);
  const before = JSON.stringify(store.getTask(YOU, id));
  const defer = page.locator('#detail-fields .edit-day[aria-label="Defer until"]');
  const due = page.locator('#detail-fields .edit-day[aria-label="Due"]');
  await defer.fill("someday soon");
  await due.fill("later on");
  await page.click(`.row[data-task-id='${other}'] .row-title`);
  await page.locator(`#detail-fields .edit[data-task-id="${other}"]`).waitFor({ state: "attached" });
  await noticeSays(page, `The defer and due days of "Renew passports" aren't changed: "someday soon" and "later on" aren't days. What you typed waits in their boxes.`);
  assert.equal(JSON.stringify(store.getTask(YOU, id)), before, "nothing saved");
  await openTask(page, id);
  assert.deepEqual([await defer.inputValue(), await due.inputValue()], ["someday soon", "later on"]);
});
