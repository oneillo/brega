// Batch 26, A-1 (B-5), a change to how the person works: changes made
// outside the window arrive with a word. When an agent's change (or the
// command line's) adds, moves or takes away a row the person can see on the
// Tasks tab, one short notice says so, one for a burst; a row an agent added
// has a "New" mark until the person opens it. The notice is worked out in the
// page from the views it already gets; the mark stays across a restart until
// the person opens the task (Batch 29, tests/b29-new-kept.test.ts). The
// person's own ticks and edits never set it off, and it never takes the place
// of a notice with Undo. The window stays hidden, on a throwaway data folder.
import test from "node:test";
import assert from "node:assert/strict";
import type { Page } from "playwright-core";
import { outsideWords } from "../src/renderer/edit/notices.ts";
import { NEW_MARK } from "../src/renderer/lists/index.ts";
import type { Actor, Store } from "../src/store/index.ts";
import { TEST_AGENTS } from "./helpers/connector-client.ts";
import { eventually, launchApp } from "./helpers/window.ts";
import { OWN, YOU } from "./security-window-helpers.ts";
import { notice, noticeSays, openTask, rowOf, rowShown, storeHas, TODAY, TOMORROW } from "./window-edit-helpers.ts";

test("the notice's words for changes made outside the window", () => {
  const one = (title: string) => ({ kind: "added", title, by: "Trainer" }) as const;
  assert.equal(outsideWords([one("Book the Porto hotel")], 0), 'Trainer added "Book the Porto hotel".');
  assert.equal(outsideWords([one("A"), one("B")], 0), "Trainer added 2 tasks.");
  assert.equal(outsideWords([one("A"), { kind: "added", title: "B", by: "Writer" }], 0), "2 tasks were added.");
  assert.equal(outsideWords([{ kind: "moved", title: "Call the bank", to: "Tomorrow" }], 0), '"Call the bank" moved to Tomorrow.');
  assert.equal(outsideWords([{ kind: "moved", title: "A", to: "Tomorrow" }, { kind: "moved", title: "B", to: "Tomorrow" }], 0), "2 tasks moved to Tomorrow.");
  assert.equal(outsideWords([{ kind: "moved", title: "A", to: "Tomorrow" }, { kind: "moved", title: "B", to: "Upcoming" }], 0), "2 tasks moved.");
  assert.equal(outsideWords([{ kind: "left", title: "Order more coffee beans" }], 1), '"Order more coffee beans" left the list. It\'s in Review.');
  assert.equal(outsideWords([{ kind: "left", title: "Order more coffee beans" }], 0), '"Order more coffee beans" left the list.');
  assert.equal(outsideWords([{ kind: "left", title: "A" }, { kind: "left", title: "B" }], 2), "2 tasks left the list. They're in Review.");
  assert.equal(outsideWords([{ kind: "left", title: "A" }, { kind: "left", title: "B" }, { kind: "left", title: "C" }], 1), "3 tasks left the list. 1 is in Review.");
  assert.equal(outsideWords([{ kind: "left", title: "A" }, { kind: "left", title: "B" }, { kind: "left", title: "C" }], 2), "3 tasks left the list. 2 are in Review.");
  assert.equal(outsideWords([one("A"), { kind: "left", title: "B" }], 1), "2 tasks changed in this list.");
});

/** The marks on the rows drawn: id, the mark's words, and the row's name for VoiceOver. */
const marks = (page: Page) =>
  page.evaluate(() =>
    [...document.querySelectorAll<HTMLElement>("#view .row[data-task-id]")]
      .filter((row) => row.querySelector(".row-new"))
      .map((row) => ({ id: Number(row.dataset.taskId), words: row.querySelector(".row-new")!.textContent, name: row.getAttribute("aria-label") })),
  );
const marked = async (page: Page) => (await marks(page)).map((m) => m.id).sort((a, b) => a - b);

test("an agent's change to a row in sight says so once, in a notice; a row an agent added is marked New until opened, across a restart", async (t) => {
  const ids: Record<string, number> = {};
  let trainer: Actor | undefined;
  const { app, page, store, folder } = await launchApp(t, {
    env: { TASKS_AGENTS_DIR: TEST_AGENTS },
    prepare: (s: Store) => {
      for (const title of ["Call the bank", "Order more coffee beans", "Write the weekly update", "Pay rent"]) ids[title] = s.addTask(YOU, { title, due: TODAY }).id;
      // Trainer's session, started by you: what it adds is yours, nothing waits for your OK.
      ids.block = s.addTask(YOU, { title: "Plan next week's training block", due: TOMORROW }).id;
      trainer = { kind: "started session", via: "connector", session: s.startSession(YOU, ids.block, "trainer").session };
    },
  });
  await rowShown(page, ids["Pay rent"]!);
  assert.deepEqual(await marked(page), [], "nothing marked when the window starts");

  // Two tasks from Trainer, in a burst: one notice, both rows marked, named for VoiceOver.
  const hotel = store.addTask(trainer!, { title: "Book the Porto hotel", due: TODAY }).id;
  const flights = store.addTask(trainer!, { title: "Book the Porto flights", due: TODAY }).id;
  await rowShown(page, flights);
  await noticeSays(page, "Trainer added 2 tasks.");
  await eventually(async () => (await marked(page)).length === 2, 3_000, "both marked");
  const two = await marks(page);
  assert.deepEqual(two.map((m) => m.words), [NEW_MARK, NEW_MARK]);
  for (const m of two) assert.match(m.name!, /, new$/, "the mark is in the row's name");
  assert.equal(await page.locator("#notice .notice-undo").count(), 0, "no Undo: the window can't take back an agent's change");

  // Opened, a task's mark goes; the other keeps its own.
  await openTask(page, hotel);
  await eventually(async () => JSON.stringify(await marked(page)) === JSON.stringify([flights]), 3_000, "only the flights marked");

  // An agent in a session you opened finishes a task in sight: it left, and it is in Review.
  store.finishTask(OWN, ids["Order more coffee beans"]!, "Ordered two bags.");
  await noticeSays(page, '"Order more coffee beans" left the list. It\'s in Review.');
  // Closing the task: a notice without Undo goes once it stops being true there (Batch 25).
  await page.keyboard.press("Escape");
  await eventually(async () => (await notice(page)) === "", 3_000, "the notice gone");

  // One moves it to tomorrow, out of Today.
  store.updateTask(OWN, ids["Call the bank"]!, { due: TOMORROW });
  await noticeSays(page, '"Call the bank" moved to Tomorrow.');

  // Your own tick says what it always did, with Undo; an agent's task arriving meanwhile doesn't take its place.
  await rowOf(page, ids["Write the weekly update"]!).locator(".row-done").click();
  await storeHas(store, ids["Write the weekly update"]!, (x) => x.status === "done", "your tick");
  const yours = await noticeSays(page, 'Marked "Write the weekly update" done.');
  assert.equal(await page.locator("#notice .notice-undo").count(), 1, "your notice has its Undo");
  const later = store.addTask(OWN, { title: "Renew the parking permit", due: TODAY }).id;
  await rowShown(page, later);
  await eventually(async () => (await marked(page)).includes(later), 3_000, "the new row marked");
  await page.evaluate(() => new Promise((r) => setTimeout(r, 300)));
  assert.equal(await notice(page), yours, "your notice with Undo stays");
  assert.equal(await page.locator("#notice .notice-undo").count(), 1, "with its Undo");

  // A new window: the tasks not opened are still New (Batch 29), the hotel isn't; no notice.
  await app.close();
  const again = await launchApp(t, { folder, env: { TASKS_AGENTS_DIR: TEST_AGENTS } });
  await rowShown(again.page, later);
  await eventually(async () => JSON.stringify(await marked(again.page)) === JSON.stringify([flights, later]), 3_000, "the unopened ones still New");
  assert.equal(await notice(again.page), "", "and nothing to say");
});

test("your own changes never set the notice off, and an agent's task added out of sight says nothing", async (t) => {
  const { page, store } = await launchApp(t, { prepare: (s) => void s.addTask(YOU, { title: "Call the bank", due: TODAY }) });
  await rowShown(page, 1);
  // Your quick add: its own notice, no mark.
  const box = page.locator(".quick-add-input");
  await box.fill("Buy stamps");
  await box.press("Enter");
  await noticeSays(page, 'Added "Buy stamps" to No date.');
  assert.deepEqual(await marked(page), [], "your own task isn't marked");
  // An agent's task in Tomorrow, a closed group: out of sight, nothing said; the notice is still yours.
  const said = await notice(page);
  const hidden = store.addTask(OWN, { title: "Pick up the dry cleaning", due: TOMORROW }).id;
  await eventually(async () => (await page.locator('.group[data-group="tomorrow"] .group-count').textContent()) === "1", 3_000, "Tomorrow's count");
  assert.equal(await notice(page), said, "nothing said for a row out of sight");
  // Once Tomorrow is opened, the row is there, marked New.
  await page.click('.group[data-group="tomorrow"] .group-heading');
  await rowShown(page, hidden);
  assert.deepEqual(await marked(page), [hidden]);
});
