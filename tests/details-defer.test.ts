// Defer until on a task that is done or dropped (Batch 10, F-24), in the
// real app with its window hidden: out of use, as Tomorrow and Next week
// beside it, since there is nothing left to put off. Bring back gives it
// back. Since Batch 26 (S-18) its box and buttons aren't shown at all on
// such a task, and Due is out of use too: each shows as a plain fact
// (tests/b26-details-done.test.ts); before, they were greyed.
import test from "node:test";
import assert from "node:assert/strict";
import type { Page } from "playwright-core";
import { today as todayOf } from "../src/store/index.ts";
import { launchApp } from "./helpers/window.ts";
import { findAndOpen } from "./window-edit-helpers.ts";
import { firstDrawn } from "./window-lists-screen.ts";
import { window as YOU } from "./helpers/store-setup.ts";

const TODAY = todayOf(new Date());

/** Defer until in the open task: whether each part can be used, and whether its box shows. */
function readDefer(page: Page) {
  return page.evaluate(() => {
    const setting = document.querySelector("#detail-fields .edit-field-defer")!;
    const field = setting.querySelector<HTMLInputElement>(".edit-day")!;
    return {
      box: !field.disabled,
      clear: !setting.querySelector<HTMLButtonElement>(".edit-clear")!.disabled,
      later: [...setting.querySelectorAll<HTMLButtonElement>(".edit-defer-to")].map((b) => !b.disabled),
      shown: field.getClientRects().length > 0,
      due: !document.querySelector<HTMLInputElement>('#detail-fields .edit-day[aria-label="Due"]')!.disabled,
    };
  });
}

test("Defer until is out of use on a done or dropped task, and back once the person brings it back", async (t) => {
  const ids: Record<string, number> = {};
  const { page, store } = await launchApp(t, {
    prepare: (s) => {
      ids.open = s.addTask(YOU, { title: "Water the ferns", due: TODAY, deferUntil: TODAY }).id;
      ids.done = s.addTask(YOU, { title: "Pay the electricity bill", due: TODAY, deferUntil: TODAY }).id;
      s.finishTask(YOU, ids.done);
      ids.dropped = s.addTask(YOU, { title: "Return the library books", due: TODAY }).id;
      s.dropTask(YOU, ids.dropped);
    },
  });
  await firstDrawn(page);
  const inUse = { box: true, clear: true, later: [true, true], shown: true, due: true };

  await findAndOpen(page, "ferns", ids.open!);
  assert.deepEqual(await readDefer(page), inUse);
  await findAndOpen(page, "electricity", ids.done!);
  assert.deepEqual(await readDefer(page), { box: false, clear: false, later: [false, false], shown: false, due: false });
  await findAndOpen(page, "library", ids.dropped!);
  const dropped = await readDefer(page);
  assert.deepEqual([dropped.box, dropped.later, dropped.shown], [false, [false, false], false]);

  // Brought back: Defer until can be used again.
  await page.click("#detail-start .edit-restore");
  await page.waitForFunction(() => !document.querySelector<HTMLInputElement>("#detail-fields .edit-field-defer .edit-day")!.disabled);
  const back = await readDefer(page);
  assert.deepEqual([back.box, back.later, back.shown], [true, [true, true], true]);
  assert.equal(store.getTask(YOU, ids.dropped!).status, "open");
});
