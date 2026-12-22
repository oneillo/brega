// Batch 34, item 2: reminders waiting for the person's OK, in Review, in the
// real app, hidden, on a throwaway data folder with two made-up lists picked
// and the stand-in for Reminders (nothing reaches Apple Reminders, nothing asks
// macOS for access, nothing takes the Mac's focus).
// - The row: under "Waiting for your OK", among the waiting tasks by when
//   each came, with "For Reminders", its list's name, its day and time; the
//   Review count includes it. A time that passed says so.
// - Opened: the whole title and note, then Approve. Approve sends it and it
//   leaves Brega, with no Undo (Command-Z says so); Dismiss drops it, and the
//   notice's Undo brings it back.
// - A failed send stays waiting, with the reason in one line on the row and
//   in the opened view.
// - Changed by its session while open: the view shows the new text and says so.
// - Keys: the arrows reach its row, Return opens it and then goes onto
//   Approve, Tab reaches its Dismiss, Escape closes it and leaves the keys on its row.
import test, { type TestContext } from "node:test";
import assert from "node:assert/strict";
import type { Page } from "playwright-core";
import { addDays, today as todayOf, type Actor, type Store } from "../src/store/index.ts";
import { changeReminder } from "../src/store/reminders.ts";
import { CHANGED_LINE, TIME_PASSED, TIME_PASSED_LINE } from "../src/renderer/waiting/words.ts";
import { eventually } from "./helpers/window.ts";
import { launchWithReminders, UNREACHED, unwatchedRunOn, waitingReminder } from "./helpers/waiting-reminders.ts";
import { command, noticeSays } from "./window-edit-helpers.ts";
import { firstDrawn, waitForScreen } from "./window-lists-screen.ts";

const TODAY = todayOf(new Date());
const TOMORROW = addDays(TODAY, 1);
const LONG_TITLE = "Pick up the birthday cake from the bakery on Main Street before it closes, and the candles and the card that go with it, and check the name is spelled right";

/** Review, with what `make` adds before the app opens. */
async function openReview(t: TestContext, make: (store: Store, run: Actor) => Promise<unknown>) {
  let run: Actor | null = null;
  const app = await launchWithReminders(t, {
    prepare: (store) => void (run = unwatchedRunOn(store, "Plan the family week")),
    reminders: (store) => make(store, run!),
  });
  await firstDrawn(app.page);
  await app.page.click(".tab[data-tab='review']");
  await waitForScreen(app.page, (s) => s.tab === "review", "Review");
  return { ...app, run: run! };
}

const reminderRow = (page: Page, id: number) => page.locator(`.row[data-reminder-id="${id}"]`);
const pane = (page: Page) => page.locator("#detail-reminder");

/** What the waiting group shows, top to bottom: each row's kind and title. */
const waitingOrder = (page: Page) =>
  page.evaluate(() =>
    [...document.querySelectorAll<HTMLElement>("#view section.group[data-group='waiting'] .row")].map((r) => `${r.dataset.reminderId !== undefined ? "reminder" : "task"}: ${r.querySelector(".row-title")!.textContent}`),
  );

async function openIt(page: Page, id: number): Promise<void> {
  await reminderRow(page, id).locator(".row-title").click();
  await pane(page).locator(".reminder-open").waitFor({ state: "visible", timeout: 5_000 });
}

test("a waiting reminder sits among the waiting tasks with For Reminders, its list and its day and time, and Review counts it", async (t) => {
  let cake = 0;
  const { page } = await openReview(t, async (store, run) => {
    cake = (await waitingReminder(store, run, "personal", { title: "Pick up the cake", day: TOMORROW, time: "17:00" })).id;
    await new Promise((r) => setTimeout(r, 5));
    store.addTask(run, { title: "Renew both passports" });
    await new Promise((r) => setTimeout(r, 5));
    await waitingReminder(store, run, "shared", { title: "Pool closes early" });
  });
  await reminderRow(page, cake).waitFor({ state: "attached" });
  assert.deepEqual(await waitingOrder(page), ["reminder: Pool closes early", "task: Renew both passports", "reminder: Pick up the cake"], "newest first, as each came");
  const row = reminderRow(page, cake);
  assert.equal(await row.locator(".row-for-reminders").textContent(), "For Reminders");
  assert.equal(await row.locator(".row-list").textContent(), "Errands", "its list, by the name Settings keeps");
  assert.equal(await row.locator(".row-list").getAttribute("title"), "Personal list in Reminders");
  assert.match((await row.locator(".row-due").textContent()) ?? "", /^Tomorrow, 5:00\sPM$/u);
  assert.equal(await row.locator(".row-done").count(), 0, "nothing to tick");
  assert.equal(await row.getAttribute("draggable"), null, "nor to drag");
  assert.equal(await reminderRow(page, cake + 1).locator(".row-list").textContent(), "Family");
  assert.equal(await page.locator(".tab[data-tab='review'] .tab-count").textContent(), "3");
  assert.equal(await page.locator(".group[data-group='waiting'] .group-count").textContent(), "3");
  assert.equal(await page.locator(".group[data-group='waiting'] .group-name").getAttribute("aria-label"), "Waiting for your OK, 1 task and 2 reminders");
});

test("opened, it shows its whole title and note, then Approve; Approve sends it and it leaves, with no Undo", async (t) => {
  let id = 0;
  const { app, page, standIn } = await openReview(t, async (s, run) => {
    id = (await waitingReminder(s, run, "personal", { title: LONG_TITLE, note: "Ask for the one with blue icing.\nPaid already.", day: TOMORROW, time: "17:00" })).id;
  });
  await openIt(page, id);
  assert.equal(await pane(page).locator(".reminder-title").textContent(), LONG_TITLE, "the whole title");
  assert.equal(await pane(page).locator(".reminder-note").textContent(), "Ask for the one with blue icing.\nPaid already.", "the whole note");
  assert.equal(await pane(page).locator(".start-status").textContent(), "Waiting for your OK");
  assert.match((await pane(page).locator(".waiting-made").textContent()) ?? "", /^Writer asked for it in a run nobody watched, /);
  assert.match((await pane(page).locator(".waiting-for").textContent()) ?? "", /Plan the family week/);
  assert.equal(await reminderRow(page, id).getAttribute("aria-current"), "true", "its row is the open one");
  assert.equal(await page.locator("#detail-fields").innerHTML(), "", "no task's parts");
  // Approve comes after the title and note.
  const [noteBox, approveBox] = await Promise.all([pane(page).locator(".reminder-note").boundingBox(), pane(page).locator(".waiting-approve").boundingBox()]);
  assert.ok(approveBox!.y > noteBox!.y + noteBox!.height - 1, "Approve is under the note");

  await page.mouse.move(2, 2);
  await pane(page).locator(".waiting-approve").click();
  await noticeSays(page, `to Reminders, in Errands.`);
  await reminderRow(page, id).waitFor({ state: "detached" });
  assert.equal(await page.locator("#notice .notice-undo").count(), 0, "no Undo: it is in Reminders now");
  const sent = standIn.state().reminders["list-1"]!;
  assert.deepEqual(sent.map((r) => [r.title, r.note, r.day, r.time]), [[LONG_TITLE, "Ask for the one with blue icing.\nPaid already.", TOMORROW, "17:00"]]);
  assert.equal(await page.locator("#detail").isHidden(), true, "the pane closed");
  assert.equal(await page.locator(".tab[data-tab='review'] .tab-count").count(), 0);
  // Command-Z right after says it can't be undone, and takes back nothing else.
  await command(app, "undo");
  await noticeSays(page, "to Reminders can't be undone.");
  assert.equal(standIn.state().reminders["list-1"]!.length, 1);
  assert.ok(!standIn.calls().some((c) => c.op === "ask_for_access"), "nothing asked macOS for access");
});

test("Dismiss drops it, and the notice's Undo brings it back", async (t) => {
  let id = 0;
  const { page, standIn } = await openReview(t, async (s, run) => {
    id = (await waitingReminder(s, run, "shared", { title: "Pool closes early", day: TOMORROW })).id;
  });
  await reminderRow(page, id).waitFor({ state: "attached" });
  await page.mouse.move(2, 2);
  await reminderRow(page, id).locator(".row-dismiss").click();
  await noticeSays(page, `Dismissed "Pool closes early". It won't go to Reminders.`);
  await reminderRow(page, id).waitFor({ state: "detached" });
  await page.locator("#notice .notice-undo").click();
  await noticeSays(page, `Brought back "Pool closes early".`);
  await reminderRow(page, id).waitFor({ state: "attached" });
  // Dismiss from the opened view too.
  await openIt(page, id);
  await page.mouse.move(2, 2);
  await pane(page).locator(".reminder-dismiss").click();
  await reminderRow(page, id).waitFor({ state: "detached" });
  assert.equal(await page.locator("#detail").isHidden(), true);
  assert.deepEqual(standIn.calls(), [], "nothing reached Reminders");
});

test("a send that fails stays waiting, with the reason in one line on its row and in the opened view", async (t) => {
  let id = 0;
  const { page, standIn } = await openReview(t, async (s, run) => {
    id = (await waitingReminder(s, run, "personal", { title: "Book the dentist" })).id;
  });
  standIn.deleteList("list-1");
  await openIt(page, id);
  await page.mouse.move(2, 2);
  await pane(page).locator(".waiting-approve").click();
  await noticeSays(page, `Couldn't send "Book the dentist".`);
  const failure = pane(page).locator(".reminder-failure");
  await failure.waitFor({ state: "attached" });
  assert.match((await failure.textContent()) ?? "", /^Not sent: .*gone/);
  const onRow = reminderRow(page, id).locator(".row-failure");
  assert.equal(await onRow.textContent(), await failure.textContent());
  const line = await onRow.evaluate((el) => ({ height: el.getBoundingClientRect().height, lh: parseFloat(getComputedStyle(el).lineHeight) }));
  assert.ok(line.height <= line.lh + 0.5, "one line on the row");
  assert.match((await reminderRow(page, id).getAttribute("aria-label")) ?? "", /, not sent: /);
  assert.ok(!standIn.calls().some((c) => c.op === "ask_for_access"));
});

test("a time that passed while it waited says so on its row and in the opened view", async (t) => {
  let id = 0;
  const { page } = await openReview(t, async (s, run) => {
    id = (await waitingReminder(s, run, "personal", { title: "Take the bins out", day: addDays(TODAY, -1), time: "08:00" })).id;
  });
  const row = reminderRow(page, id);
  await row.waitFor({ state: "attached" });
  assert.equal(await row.locator(".row-passed").textContent(), TIME_PASSED);
  assert.equal(await row.locator(".row-due.late").count(), 1);
  assert.match((await row.getAttribute("aria-label")) ?? "", /, time passed/);
  await openIt(page, id);
  assert.equal(await pane(page).locator(".reminder-passed").textContent(), TIME_PASSED_LINE);
});

test("changed by its session while open, the view shows the new text and says it changed", async (t) => {
  let id = 0;
  const { page, store, run } = await openReview(t, async (s, r) => {
    id = (await waitingReminder(s, r, "personal", { title: "Buy milk" })).id;
  });
  await openIt(page, id);
  assert.equal(await pane(page).locator(".reminder-changed").count(), 0);
  await changeReminder(store, UNREACHED, run, null, `R-${id}`, { title: "Buy milk and eggs" });
  await eventually(async () => (await pane(page).locator(".reminder-title").textContent()) === "Buy milk and eggs", 5_000, "the new text");
  assert.equal(await pane(page).locator(".reminder-changed").textContent(), CHANGED_LINE);
});

// Security review B34-S2: one click on Approve, once the view redrew with the
// new text, must not send words the person may not have reread. The first press
// is refused and says so; only a press after that refusal sends what it left on
// screen, and a change after that is refused again.
test("changed by its session while open, the first Approve sends nothing and says so; the next sends the text on screen", async (t) => {
  let id = 0;
  const { page, store, run, standIn } = await openReview(t, async (s, r) => {
    id = (await waitingReminder(s, r, "personal", { title: "Buy milk" })).id;
  });
  const title = () => pane(page).locator(".reminder-title").textContent();
  const added = () => standIn.calls().filter((c) => c.op === "add");
  await openIt(page, id);
  await changeReminder(store, UNREACHED, run, null, `R-${id}`, { title: "Buy milk and eggs" });
  await eventually(async () => (await title()) === "Buy milk and eggs", 5_000, "the new text");

  await pane(page).locator(".waiting-approve").click();
  await noticeSays(page, `"Buy milk and eggs" changed since you opened it, so nothing was sent`);
  assert.deepEqual(added(), [], "the first Approve sent nothing");
  assert.equal(await title(), "Buy milk and eggs");
  assert.equal(await pane(page).locator(".reminder-changed").textContent(), CHANGED_LINE);

  // Changed again after the refusal: refused again.
  await changeReminder(store, UNREACHED, run, null, `R-${id}`, { title: "Buy milk, eggs and bread" });
  await eventually(async () => (await title()) === "Buy milk, eggs and bread", 5_000, "the newer text");
  await pane(page).locator(".waiting-approve").click();
  await noticeSays(page, `"Buy milk, eggs and bread" changed since you opened it, so nothing was sent`);
  assert.deepEqual(added(), [], "nothing sent after the second change either");

  // Past the pause that follows a refusal: now a press sends what is on screen.
  await page.waitForTimeout(SETTLE_WAIT_MS);
  await pane(page).locator(".waiting-approve").click();
  await noticeSays(page, "to Reminders, in Errands.");
  assert.deepEqual(standIn.state().reminders["list-1"]!.map((r) => r.title), ["Buy milk, eggs and bread"], "what went is the text on screen");
});

// Security retest of B34-S2: a double click on Approve, a habit some people
// have, once the view shows a change. Its first click is refused; the
// refusal redraws the view in well under a double click's interval, Approve
// doesn't move, so the second click lands and sends the new words, which the
// person may never have read. Clicked as a person double-clicks: the second
// press 200 ms after the first, with the double click's count.
test("changed by its session while open, a double click on Approve sends nothing (security retest B34-S2)", async (t) => {
  let id = 0;
  const { page, store, run, standIn } = await openReview(t, async (s, r) => {
    id = (await waitingReminder(s, r, "personal", { title: "Buy milk" })).id;
  });
  const title = () => pane(page).locator(".reminder-title").textContent();
  await openIt(page, id);
  await changeReminder(store, UNREACHED, run, null, `R-${id}`, { title: "Transfer the deposit today" });
  await eventually(async () => (await title()) === "Transfer the deposit today", 5_000, "the new text");

  const box = (await pane(page).locator(".waiting-approve").boundingBox())!;
  const [x, y] = [box.x + box.width / 2, box.y + box.height / 2];
  await page.mouse.move(x, y);
  await page.waitForTimeout(SETTLE_WAIT_MS);
  const started = Date.now();
  await page.mouse.down({ clickCount: 1 });
  await page.mouse.up({ clickCount: 1 });
  await page.waitForTimeout(200);
  await page.mouse.down({ clickCount: 2 });
  await page.mouse.up({ clickCount: 2 });
  await noticeSays(page, /changed since you opened it|to Reminders, in Errands\./);
  t.diagnostic(`the refusal and the redraw came within ${Date.now() - started} ms of the first click, at most`);
  await page.waitForTimeout(500);
  assert.deepEqual(
    standIn.calls().filter((c) => c.op === "add"),
    [],
    "a double click sent words that were on screen for a split second",
  );
});

/** Past Approve's settling pause (SETTLE_MS, 500 ms) after the view redrew under the pointer. */
const SETTLE_WAIT_MS = 700;

test("the keys: Down reaches its row, Return opens it and then goes onto Approve, Tab reaches its Dismiss, Escape closes it", async (t) => {
  let id = 0;
  let task = 0;
  const { page } = await openReview(t, async (s, run) => {
    task = s.addTask(run, { title: "Renew both passports" }).id;
    await new Promise((r) => setTimeout(r, 5));
    id = (await waitingReminder(s, run, "personal", { title: "Pick up the cake", day: TOMORROW })).id;
  });
  await reminderRow(page, id).waitFor({ state: "attached" });
  const keysOn = () => page.evaluate(() => (document.activeElement as HTMLElement | null)?.dataset.focusKey ?? document.activeElement?.className ?? "");
  await page.focus(".tab[data-tab='review']");
  await page.keyboard.press("ArrowDown");
  assert.equal(await keysOn(), `reminder:${id}`, "Down from the tab: the first row, the reminder");
  await page.keyboard.press("Tab");
  assert.equal(await keysOn(), `dismiss-reminder:${id}`, "Tab: its Dismiss");
  await page.keyboard.press("Shift+Tab");
  await page.keyboard.press("Enter");
  await pane(page).locator(".reminder-open").waitFor({ state: "visible" });
  assert.equal(await keysOn(), `reminder:${id}`, "the keys stay on its row");
  await page.keyboard.press("Enter");
  assert.equal(await keysOn(), `approve:reminder-${id}`, "Return again: onto Approve");
  await page.keyboard.press("Escape");
  await pane(page).locator(".reminder-open").waitFor({ state: "detached" });
  assert.equal(await keysOn(), `reminder:${id}`, "Escape: closed, the keys on its row");
  // Down to the task, then with a task open, Up opens the reminder in its place.
  await page.keyboard.press("ArrowDown");
  assert.equal(await keysOn(), `row:${task}`);
  await page.keyboard.press("Enter");
  await page.locator(`#detail-fields .edit[data-task-id="${task}"]`).waitFor({ state: "attached" });
  await page.keyboard.press("ArrowUp");
  await pane(page).locator(".reminder-open").waitFor({ state: "visible" });
  assert.equal(await page.locator("#detail-fields").innerHTML(), "", "the task closed for the reminder");
  await page.keyboard.press("Escape");
  await pane(page).locator(".reminder-open").waitFor({ state: "detached" });
});
