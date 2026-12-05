// A task's detail: the facts the window shows about it (ID, status, when it
// was made and by whom, when it was finished), where it stands (waiting for
// your OK, a hand-off's start, done or dropped) and its trail, read-only.
// And text an agent wrote shows as text, never as part of the page.
import test from "node:test";
import assert from "node:assert/strict";
import type { Page } from "playwright-core";
import { APP_NAME } from "../src/name.ts";
import { dayLabel } from "../src/renderer/edit/days.ts";
import { addDays, today as todayOf } from "../src/store/index.ts";
import { TEST_AGENTS } from "./helpers/connector-client.ts";
import { launchApp } from "./helpers/window.ts";
import { firstDrawn, waitForScreen } from "./window-lists-screen.ts";
import { cli as CLI, ownSession as AGENT, window as YOU } from "./helpers/store-setup.ts";

/** Open the task in the detail pane with a click on its row, and read its facts and trail. */
async function openDetail(page: Page, id: number) {
  await page.click(`.row[data-task-id='${id}'] .row-title`);
  await waitForScreen(page, (s) => s.groups.some((g) => g.rows.some((r) => r.id === id && r.selected)), `T-${id} to open`);
  await page.waitForFunction((ref) => document.querySelector("#detail-facts dd[data-fact='id']")?.textContent === ref, `T-${id}`);
  return page.evaluate(() => {
    const facts: Record<string, string> = {};
    const labels: Record<string, string> = {};
    for (const dd of document.querySelectorAll<HTMLElement>("#detail-facts dd")) {
      facts[dd.dataset.fact!] = dd.textContent!;
      labels[dd.dataset.fact!] = dd.previousElementSibling!.textContent!;
    }
    // The trail has its own part under the facts (src/renderer/trail/): the
    // app's words, then anyone's own words set apart; read here as one.
    const trail = [...document.querySelectorAll("#detail-trail .trail-line")].map((li) => ({
      who: li.querySelector(".trail-who")!.textContent,
      when: li.querySelector<HTMLTimeElement>(".trail-when")!.dateTime,
      text: [li.querySelector(".trail-text"), li.querySelector(".trail-said")].flatMap((el) => (el ? [el.textContent] : [])).join(" "),
    }));
    return {
      shown: !document.getElementById("detail")!.hidden,
      facts,
      labels,
      waiting: document.querySelector("#detail .facts-waiting")?.textContent ?? null,
      state: document.querySelector("#detail-start .start-status, #detail-start .start-note")?.textContent ?? null,
      finishedBy: document.querySelector("#detail .finished-by-line")?.textContent ?? null,
      trail,
      inputs: document.querySelectorAll(
        "#detail-facts input, #detail-facts textarea, #detail-facts button, #detail-facts [contenteditable], #detail-trail input, #detail-trail textarea, #detail-trail button, #detail-trail [contenteditable]",
      ).length,
    };
  });
}

test("the detail shows a task's facts and its whole trail, oldest first, with nothing in it to change", async (t) => {
  const today = todayOf(new Date());
  let id = 0;
  const { page, store } = await launchApp(t, {
    prepare: (store) => {
      id = store.addTask(CLI, { title: "Book the venue", due: today, notes: "Two options in the notes." }).id;
      store.updateTask(YOU, id, { due: addDays(today, 1) });
      store.updateTask(YOU, id, { due: today });
      store.addTrailLine(AGENT, id, "Called both places; the second has the date free.");
    },
  });
  await firstDrawn(page);
  const detail = await openDetail(page, id);
  assert.equal(detail.shown, true);
  assert.equal(detail.facts.id, "T-1");
  assert.equal(detail.facts.status, "Open");
  // One quiet line since Batch 10 (F-13): who has it is Who, above.
  assert.equal(detail.facts.who, undefined);
  assert.match(detail.facts.made!, /^made today, \d{1,2}:\d{2}\s?[AP]M$/, "by you: the trail says how");
  assert.equal(detail.facts.finished, undefined, "not finished, so no line for it");
  assert.equal(detail.facts.handoff, undefined);
  assert.equal(detail.waiting, null);
  assert.deepEqual(detail.labels, { id: "ID", status: "Status", made: "Made" });
  // Days as the window writes them (F-39).
  const [now, next] = [dayLabel(today, today), dayLabel(addDays(today, 1), today)];
  assert.deepEqual(
    detail.trail.map((line) => [line.who, line.text]),
    [
      ["You", "Made this task."],
      ["You", `Changed Due from ${now} to ${next}.`],
      ["You", `Changed Due from ${next} to ${now}.`],
      ["Your session", "Called both places; the second has the date free."],
    ],
  );
  const kept = store.trail(YOU, id);
  assert.deepEqual(detail.trail.map((line) => line.when), kept.map((line) => line.at), "each line says when");
  assert.equal(detail.inputs, 0, "the facts and the trail are read-only");

  // A line added while it is open shows within a couple of seconds.
  store.addTrailLine(AGENT, id, "Booked the second one.");
  await page.waitForFunction(() => document.querySelectorAll("#detail-trail .trail-line").length === 5, undefined, { timeout: 2_000 });
});

test("the details say when a hand-off starts, that it waits for your OK, and when it was finished", async (t) => {
  const today = todayOf(new Date());
  const ids: Record<string, number> = {};
  const { page } = await launchApp(t, {
    // A Mac with the trainer on it: a hand-off to an agent it lacks says so instead (review B7-3).
    env: { TASKS_AGENTS_DIR: TEST_AGENTS },
    prepare: (store) => {
      // Made by a run nobody was watching: it waits for your OK.
      const host = store.addTask(YOU, { title: "Weekly sweep", who: "claude" });
      const { session } = store.startSession(CLI, host.id, "claude");
      ids.waiting = store.addTask({ kind: "started session", via: "connector", session }, { title: "Unsubscribe from the lists" }).id;
      // Handed to an agent for tomorrow morning.
      ids.handed = store.addTask(YOU, { title: "Plan the block", due: today }).id;
      const nine = new Date();
      nine.setDate(nine.getDate() + 1);
      nine.setHours(9, 0, 0, 0);
      store.handOff(YOU, ids.handed, "trainer", nine);
      // Finished by an agent, with what it did.
      ids.done = store.addTask(YOU, { title: "Find the warranty" }).id;
      store.finishTask(AGENT, ids.done, "Found it in the receipts folder.");
      // Dropped by you.
      ids.dropped = store.addTask(YOU, { title: "Compare desks" }).id;
      store.dropTask(YOU, ids.dropped, "Not needed.");
    },
  });
  await firstDrawn(page);

  await page.click(".whose-option[data-whose='agents']");
  await waitForScreen(page, (s) => s.whose === "agents", "Agents");
  const handed = await openDetail(page, ids.handed!);
  // Who is above; when it starts is under the row of actions, the day only (Batch 10, F-13 and F-23).
  assert.equal(handed.facts.who, undefined);
  assert.equal(handed.state, "Trainer starts it tomorrow");

  await page.click(".tab[data-tab='review']");
  await waitForScreen(page, (s) => s.tab === "review", "Review");
  const waiting = await openDetail(page, ids.waiting!);
  assert.equal(waiting.state, "Waiting for your OK");
  assert.match(waiting.waiting ?? "", /^Claude made it in a session nobody watched/);
  assert.match(waiting.facts.made!, /^made today, .+ by Claude$/);
  assert.equal(waiting.trail[0]?.who, "Claude");

  await page.click(".tab[data-tab='done']");
  await waitForScreen(page, (s) => s.tab === "done", "Done");
  const done = await openDetail(page, ids.done!);
  // Done, with its day under the row, and not again in the facts (Batch 26,
  // S-18; before, its time was there too); who did it over its note, under the title (F-10, F-24).
  assert.equal(done.state, "Done today");
  assert.equal(done.facts.status, undefined);
  assert.equal(done.labels.finished, undefined);
  assert.equal(done.facts.finished, undefined);
  assert.match(done.finishedBy ?? "", /^Your session finished it today, /);
  assert.deepEqual(done.trail.map((l) => [l.who, l.text]), [
    ["You", "Made this task."],
    ["Your session", "Marked it done. Found it in the receipts folder."],
  ]);
  const dropped = await openDetail(page, ids.dropped!);
  assert.equal(dropped.state, "Dropped today");
  assert.equal(dropped.labels.finished, undefined);
  assert.equal(dropped.facts.finished, undefined);
  assert.equal(dropped.finishedBy, null, "you dropped it: nothing over the notes");
});

test("text an agent wrote, HTML and all, shows as text: in a row and in the trail", async (t) => {
  const today = todayOf(new Date());
  const title = `<img src="x" onerror="document.body.dataset.hacked='yes'"><b>Bold</b> & "quoted"`;
  const line = `<script>document.body.dataset.hacked='yes'</script><a href="https://example.com">a link</a>`;
  let id = 0;
  const { page } = await launchApp(t, {
    prepare: (store) => {
      id = store.addTask(AGENT, { title, due: today, notes: line }).id;
      store.addTrailLine(AGENT, id, line);
    },
  });
  await firstDrawn(page);
  await page.click(".whose-option[data-whose='all']");
  await waitForScreen(page, (s) => s.whose === "all", "All");
  const detail = await openDetail(page, id);
  assert.equal(await page.textContent(`.row[data-task-id='${id}'] .row-title`), title);
  assert.equal(detail.trail.at(-1)?.text, line);
  const added = await page.evaluate(() => ({
    elements: document.querySelectorAll("#view img, #view b, #detail-facts script, #detail-facts a, #detail-trail script, #detail-trail a").length,
    hacked: document.body.dataset.hacked ?? null,
  }));
  assert.deepEqual(added, { elements: 0, hacked: null }, "nothing an agent wrote became part of the page");
});

test(`the name on the window comes from the one place it is kept`, async (t) => {
  const { page, app } = await launchApp(t);
  await firstDrawn(page);
  assert.equal(await page.title(), APP_NAME);
  assert.equal(await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.getTitle()), APP_NAME);
});
