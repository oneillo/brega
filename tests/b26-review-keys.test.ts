// Batch 26, A-5 (B-3, its later part): keys for Looks good and Reopen on a
// task an agent finished, in Review, its row holding the keys or its details
// open; and Task menu items for them, greyed where they can't act. A key
// presses the button itself, so the button's guard against a second press
// covers a double press of the key too. No key for Dismiss or Approve, and
// no key acts on a task waiting for the person's OK. The window stays
// hidden, on a throwaway data folder, and never takes the Mac's focus.
import test from "node:test";
import assert from "node:assert/strict";
import type { ElectronApplication, Page } from "playwright-core";
import { NOT_IN_REVIEW, waitingWords } from "../src/renderer/keys/index.ts";
import { SETTLE_MS } from "../src/renderer/waiting/index.ts";
import { keyWords, TASK_KEYS } from "../src/renderer/keys/table.ts";
import type { Store } from "../src/store/index.ts";
import { asSession } from "./helpers/store-setup.ts";
import { eventually, launchApp } from "./helpers/window.ts";
import { OWN, unwatchedRun, YOU } from "./security-window-helpers.ts";
import { chooseMenu, noticeSays, openTask, taskIn, TODAY } from "./window-edit-helpers.ts";
import { firstDrawn } from "./window-lists-screen.ts";

const ITEMS = ["looks-good", "reopen"] as const;

test("Looks Good and Reopen are Task menu items with keys of their own: Shift-Command-L and Shift-Command-O", () => {
  const keys = TASK_KEYS.flat().filter((k) => (ITEMS as readonly string[]).includes(k.command));
  assert.deepEqual(
    keys.map((k) => [k.label, keyWords(k.accelerator), k.plain ?? null, k.fromBox]),
    [
      ["Looks Good", "Shift-Command-L", null, false],
      ["Reopen", "Shift-Command-O", null, false],
    ],
  );
  // Right after Mark Done and Drop, in a group of their own.
  const groups = TASK_KEYS.map((g) => g.map((k) => k.command));
  assert.deepEqual(groups[groups.findIndex((g) => g.includes("drop")) + 1], [...ITEMS]);
  // None for Dismiss or Approve.
  assert.ok(!TASK_KEYS.flat().some((k) => /dismiss|approve/i.test(k.command + k.label)));
});

/** Which of the two items can be chosen now. */
const enabled = (app: ElectronApplication) => app.evaluate(({ Menu }, ids) => ids.filter((id) => Menu.getApplicationMenu()!.getMenuItemById(id)!.enabled), [...ITEMS]);

async function itemsAre(app: ElectronApplication, want: readonly string[], what: string): Promise<void> {
  let last: string[] = [];
  try {
    await eventually(async () => JSON.stringify((last = await enabled(app))) === JSON.stringify(want), 5_000, what);
  } catch {
    assert.deepEqual(last, want, what);
  }
}

/** Every notice said from now on, in order, for counting what one press did. */
const listen = (page: Page) =>
  page.evaluate(() => {
    const said: string[] = [];
    (window as unknown as { said: string[] }).said = said;
    const box = document.getElementById("notice")!;
    // A notice drawn again with the same words is the same notice.
    let last = "";
    new MutationObserver(() => {
      const text = box.querySelector(".notice-words")?.textContent ?? "";
      if (text && text !== last) said.push(text);
      last = text;
    }).observe(box, { childList: true, subtree: true, characterData: true });
  });
const heard = (page: Page) => page.evaluate(() => (window as unknown as { said: string[] }).said.slice());

/**
 * The key pressed twice at once, by the page's own key events, so the second
 * reaches the window while the first is still on its way, whatever the Mac's speed.
 */
const pressTwice = (page: Page, letter: "l" | "o") =>
  page.evaluate((letter) => {
    const target = document.activeElement ?? document.body;
    for (let i = 0; i < 2; i++) {
      target.dispatchEvent(new KeyboardEvent("keydown", { key: letter.toUpperCase(), code: `Key${letter.toUpperCase()}`, metaKey: true, shiftKey: true, bubbles: true, cancelable: true }));
    }
  }, letter);

const keysOnRow = (page: Page, id: number) => page.locator(`.row[data-task-id="${id}"]`).focus();

function fill(store: Store) {
  const own = (title: string) => {
    const id = store.addTask(OWN, { title, due: TODAY }).id;
    store.finishTask(OWN, id, `Done: ${title}.`);
    return id;
  };
  const ids = { plain: 0, cake: 0, desks: 0, post: 0, receipts: 0, waiting: 0 };
  ids.plain = store.addTask(YOU, { title: "Water the plants", due: TODAY }).id;
  ids.cake = own("Order the birthday cake");
  ids.desks = own("Compare standing desks");
  ids.receipts = own("Sort the receipts");
  ids.post = store.addTask(YOU, { title: "Draft the post", due: TODAY, who: "writer" }).id;
  const { session } = store.startSession(YOU, ids.post, "writer");
  store.finishTask(asSession(session), ids.post, "Drafted it.");
  store.endSession(YOU, session.id);
  ids.waiting = store.addTask(unwatchedRun(store).run, { title: "Renew the passports" }).id;
  return ids;
}

test("in Review, Shift-Command-L and Shift-Command-O press Looks good and Reopen: on the row with the keys or the open task, once for a double press; greyed and refused elsewhere", async (t) => {
  let ids = { plain: 0, cake: 0, desks: 0, post: 0, receipts: 0, waiting: 0 };
  const { app, page, store } = await launchApp(t, { prepare: (s) => void (ids = fill(s)) });
  await firstDrawn(page);
  await listen(page);

  // On Tasks, a task not in Review: greyed, and the key says why and does nothing.
  await keysOnRow(page, ids.plain);
  await itemsAre(app, [], "greyed on a task not in Review");
  await page.keyboard.press("Shift+Meta+KeyL");
  await noticeSays(page, NOT_IN_REVIEW);
  assert.equal(taskIn(store, ids.plain).status, "open");

  // Review: the keys on a finished row. Pressed twice at once, Looks good acts once: that task, and no other.
  await page.click('[data-tab="review"]');
  await page.waitForSelector(`.row[data-task-id="${ids.cake}"] .row-looks-good`);
  await keysOnRow(page, ids.cake);
  await itemsAre(app, [...ITEMS], "both on a finished row");
  await page.evaluate(() => void ((window as unknown as { said: string[] }).said.length = 0));
  await pressTwice(page, "l");
  await eventually(() => !taskIn(store, ids.cake).toReview, 5_000, "the cake cleared from Review");
  await page.waitForSelector(`.row[data-task-id="${ids.cake}"]`, { state: "detached" });
  await page.waitForTimeout(600);
  assert.deepEqual(await heard(page), ['Cleared "Order the birthday cake". It is still in Done.'], "one Looks good, no second");
  for (const id of [ids.desks, ids.receipts, ids.post]) assert.equal(taskIn(store, id).toReview, true, `T-${id} still in Review`);

  // The open task: Reopen, pressed twice at once, reopens it once.
  await openTask(page, ids.post);
  await page.waitForSelector("#detail .review-reopen");
  await itemsAre(app, [...ITEMS], "both on the open finished task");
  const lines = store.trail(YOU, ids.post).length;
  await page.evaluate(() => void ((window as unknown as { said: string[] }).said.length = 0));
  await pressTwice(page, "o");
  await eventually(() => taskIn(store, ids.post).status === "open", 5_000, "the post reopened");
  await page.waitForTimeout(600);
  assert.deepEqual(await heard(page), ['Reopened "Draft the post". It is back on your list.'], "one Reopen, no second");
  assert.deepEqual(
    store.trail(YOU, ids.post).slice(lines).map((l) => l.kind),
    ["restored", "changed"],
    "brought back and made yours, once",
  );
  assert.equal(taskIn(store, ids.post).who, null);

  // Picked from the Task menu with the pointer: the same.
  await page.keyboard.press("Escape");
  await keysOnRow(page, ids.desks);
  await itemsAre(app, [...ITEMS], "both on the next finished row");
  await chooseMenu(app, "looks-good");
  await eventually(() => !taskIn(store, ids.desks).toReview, 5_000, "the desks cleared by the menu");
  // A real key press, once, a moment later: right after one acted, the two keys wait SETTLE_MS (R-1).
  await page.waitForTimeout(SETTLE_MS + 100);
  await keysOnRow(page, ids.receipts);
  await page.keyboard.press("Shift+Meta+KeyO");
  await eventually(() => taskIn(store, ids.receipts).status === "open", 5_000, "the receipts reopened by the key");
  await page.waitForTimeout(SETTLE_MS + 100);

  // A task waiting for the person's OK: greyed, and the key leaves it alone, saying why. Dismiss has no key.
  await keysOnRow(page, ids.waiting);
  await itemsAre(app, [], "greyed on a task waiting for your OK");
  await page.keyboard.press("Shift+Meta+KeyL");
  await noticeSays(page, waitingWords("Renew the passports"));
  await page.keyboard.press("Shift+Meta+KeyO");
  await page.waitForTimeout(300);
  const waiting = taskIn(store, ids.waiting);
  assert.deepEqual([waiting.status, waiting.waitingForOk], ["open", true], "still waiting, not dismissed");
});

// Review, R-1: a person's two presses never come in the same tick. The first
// finishes in a few milliseconds, its task leaves Review, and the second
// arrives after: it must not press the next task's button. Real presses, 0,
// 120 and 250 ms apart, both keys, from a row and from the open task.
test("a real double press of Shift-Command-L or Shift-Command-O, 0 to 250 ms apart, acts on one task only; a press a moment later acts again", async (t) => {
  const ids: number[] = [];
  const { page, store } = await launchApp(t, {
    prepare: (s) => {
      for (let i = 1; i <= 13; i++) {
        const id = s.addTask(OWN, { title: `Finished ${String(i).padStart(2, "0")}`, due: TODAY }).id;
        s.finishTask(OWN, id, `Done ${i}.`);
        ids.push(id);
      }
    },
  });
  await firstDrawn(page);
  await page.click('[data-tab="review"]');
  await page.waitForSelector(".finished-row .row-looks-good");
  await listen(page);

  /** The finished rows in the order drawn: the first two. */
  const firstTwo = () => page.$$eval(".finished-row[data-task-id]", (rows) => rows.slice(0, 2).map((r) => Number((r as HTMLElement).dataset.taskId)));
  const acted = (id: number, letter: "l" | "o") => (letter === "l" ? !taskIn(store, id).toReview : taskIn(store, id).status === "open");
  const cases = (["row", "open"] as const).flatMap((from) => (["l", "o"] as const).flatMap((letter) => [0, 120, 250].map((gap) => ({ from, letter, gap }))));
  for (const { from, letter, gap } of cases) {
    const what = `${letter === "l" ? "Looks good" : "Reopen"} from the ${from === "row" ? "row" : "open task"}, ${gap} ms apart`;
    const [first, next] = await firstTwo();
    assert.ok(first && next, `two finished rows for ${what}`);
    if (from === "row") await keysOnRow(page, first);
    else await openTask(page, first);
    await page.evaluate(() => void ((window as unknown as { said: string[] }).said.length = 0));
    const key = `Shift+Meta+Key${letter.toUpperCase()}`;
    await page.keyboard.press(key);
    if (gap) await page.waitForTimeout(gap);
    await page.keyboard.press(key);
    await eventually(() => acted(first, letter), 5_000, `${what}: the first task`);
    // Long enough for a second press to have acted, and for the next case's press to come a moment later.
    await page.waitForTimeout(650);
    assert.equal(acted(next, letter), false, `${what}: the task under it is left alone`);
    const title = taskIn(store, first).title;
    assert.deepEqual(
      await heard(page),
      [letter === "l" ? `Cleared "${title}". It is still in Done.` : `Reopened "${title}". It is back on your list.`],
      `${what}: one notice, for that task`,
    );
    if (from === "open") await page.keyboard.press("Escape");
  }
});
