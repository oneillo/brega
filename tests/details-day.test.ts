// A day the person typed that the window can't read (Batch 10, F-15), in the real
// app with its window hidden: the box keeps what they typed, with the warning
// edge and one line beside its name (under it before Batch 26, S-14), until
// they fix it or empty it; Escape leaves it so (Batch 12,
// tests/days-escape.test.ts). Nothing is saved, and closing the task leaves
// the day as it was, with what was typed waiting in its box for when the
// task is opened again (Batch 26, S-14: before, it was dropped;
// tests/b26-details-bad-day.test.ts). Closing the window:
// make-better-window.test.ts, B8R-2.
import test from "node:test";
import assert from "node:assert/strict";
import type { Page } from "playwright-core";
import { dayLabel } from "../src/renderer/edit/days.ts";
import { addDays, today as todayOf } from "../src/store/index.ts";
import { eventually, launchApp } from "./helpers/window.ts";
import { findAndOpen, openTask } from "./window-edit-helpers.ts";
import { firstDrawn } from "./window-lists-screen.ts";
import { ownSession as AGENT, window as YOU } from "./helpers/store-setup.ts";

const TODAY = todayOf(new Date());
const NOT_A_DAY = "Not a day. Try fri.";

/** A day box, by its name, and the line beside its name. */
function readDay(page: Page, label: string) {
  return page.evaluate((label) => {
    const field = document.querySelector<HTMLInputElement>(`#detail-fields .edit-day[aria-label="${label}"]`)!;
    const setting = field.closest(".edit-field")!;
    const line = setting.querySelector<HTMLElement>(".edit-day-bad");
    const name = setting.querySelector(".edit-label")!.getBoundingClientRect();
    const under = line && !line.hidden ? line.getBoundingClientRect() : null;
    const probe = document.createElement("div");
    probe.style.color = "var(--warning-ink)";
    document.body.append(probe);
    const warning = getComputedStyle(probe).color;
    probe.remove();
    return {
      value: field.value,
      invalid: field.getAttribute("aria-invalid"),
      edge: getComputedStyle(field).borderTopColor === warning,
      line: under === null ? null : line!.textContent,
      lineColour: under === null ? null : getComputedStyle(line!).color === warning,
      under: under === null ? null : Math.round(under.top) === Math.round(name.top) && under.left >= name.right,
      describedBy: field.getAttribute("aria-describedby") === line?.id,
      notice: document.getElementById("notice")!.textContent,
    };
  }, label);
}

test("a day it can't read stays in the box, marked, with one line beside its name, until the person fixes it; nothing is saved, and closing the task leaves the day as it was", async (t) => {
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
  const due = page.locator('#detail-fields .edit-day[aria-label="Due"]');
  /** The task and its trail, but when it last changed: the agent's line below changes that. */
  const kept = () => JSON.stringify({ task: { ...store.getTask(YOU, id), updatedAt: null }, trail: store.trail(YOU, id).filter((line) => line.by.kind === "you") });
  const before = kept();

  // Typed, then left with Tab.
  await due.fill("someday");
  await due.press("Tab");
  const marked = { value: "someday", invalid: "true", edge: true, line: NOT_A_DAY, lineColour: true, under: true, describedBy: true, notice: "" };
  assert.deepEqual(await eventually(async () => {
    const now = await readDay(page, "Due");
    return now.line !== null ? now : null;
  }, 5_000, "the line under Due"), marked);
  // An agent's change lands, and the window redraws: what the person typed stays.
  store.addTrailLine(AGENT, id, "Checked the forms.");
  await page.waitForFunction(() => document.querySelectorAll("#detail-trail .trail-line").length === 2);
  assert.deepEqual(await readDay(page, "Due"), marked);
  assert.equal(kept(), before, "nothing saved");

  // Fixed: saved, and the mark and the line go.
  const tomorrow = addDays(TODAY, 1);
  await due.fill("tomorrow");
  await due.press("Enter");
  await eventually(() => store.getTask(YOU, id).due === tomorrow, 5_000, "the day saved");
  await due.press("Tab");
  await eventually(async () => (await readDay(page, "Due")).value !== "tomorrow", 5_000, "the day written as the window writes it");
  assert.deepEqual(await readDay(page, "Due"), { ...marked, value: dayLabel(tomorrow, TODAY), invalid: null, edge: false, line: null, lineColour: null, under: null, describedBy: false });

  // In Defer until with Return; Escape leaves it as typed, still marked (Batch 12), and emptied it is unmarked.
  const defer = page.locator('#detail-fields .edit-day[aria-label="Defer until"]');
  await defer.fill("whenever");
  await defer.press("Enter");
  assert.equal((await eventually(async () => (await readDay(page, "Defer until")).line, 5_000, "the line under Defer until")), NOT_A_DAY);
  await defer.press("Escape");
  const left = await readDay(page, "Defer until");
  assert.deepEqual([left.value, left.invalid, left.line], ["whenever", "true", NOT_A_DAY]);
  await defer.fill("");
  await defer.press("Enter");
  const back = (await eventually(async () => {
    const now = await readDay(page, "Defer until");
    return now.line === null ? now : null;
  }, 5_000, "Defer until unmarked"))!;
  assert.deepEqual([back.value, back.invalid, back.line], ["", null, null]);

  // Typed again and the task closed: the day is as it was, and what was typed waits in its box, marked (Batch 26, S-14; before, the task opened unmarked).
  await due.fill("someday");
  await due.press("Tab");
  await eventually(async () => (await readDay(page, "Due")).line, 5_000, "the line under Due");
  await openTask(page, other);
  await findAndOpen(page, "passports", id); // Due tomorrow now: in a group that starts closed.
  const reopened = await readDay(page, "Due");
  assert.deepEqual([reopened.value, reopened.invalid, reopened.line], ["someday", "true", NOT_A_DAY]);
  assert.equal(store.getTask(YOU, id).due, tomorrow);
});
