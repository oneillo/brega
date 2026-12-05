// Batch 10 (builder W), F-37: when another program has the tasks file, the
// window says it is waiting after about a second, stays usable meanwhile,
// and makes the change once the file is free. If the file stays busy too
// long, the words say plainly that nothing was changed. The window's writes
// wait their turn in the order the person made them.
import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { join } from "node:path";
import { windowTurns } from "../src/main/turn.ts";
import { openStore } from "../src/store/index.ts";
import { FILE_FREE_AGAIN, FILE_STAYED_BUSY, WAITING_FOR_FILE } from "../src/window/words.ts";
import { scratchFolder } from "./helpers/scratch.ts";
import { launchApp } from "./helpers/window.ts";
import { CLI, noticeSays, openTask, rowOf, storeHas, TODAY } from "./window-edit-helpers.ts";
import { firstDrawn } from "./window-lists-screen.ts";

test("the words say what is happening, and that nothing was changed when the wait ran out", () => {
  assert.equal(WAITING_FOR_FILE, "Waiting for your tasks file: another program, such as an agent, is writing to it.");
  assert.equal(FILE_FREE_AGAIN, "Saved. Your tasks file is free again.");
  assert.equal(FILE_STAYED_BUSY, "Nothing was changed: another program, such as an agent, kept your tasks file busy for too long. Try again in a moment.");
});

test("a write waits its turn without holding up anything else, runs once the file is free, keeps its order, and gives up in plain words", async (t) => {
  const folder = scratchFolder(t);
  const file = join(folder, "tasks.db");
  openStore(file).close();
  const turns = windowTurns(file, { giveUpMs: 400, stepMs: 20 });
  t.after(() => turns.close());
  const busy = () => ({ ok: false as const, message: FILE_STAYED_BUSY });

  // Free: at once.
  assert.deepEqual(await turns.inTurn(() => ({ ok: true as const, message: "made" }), busy), { ok: true, message: "made" });

  // Held by another program for a moment: the writes wait, in order, and the rest of the program goes on.
  const other = new DatabaseSync(file);
  t.after(() => other.isOpen && other.close());
  other.exec("BEGIN IMMEDIATE");
  const order: string[] = [];
  const first = turns.inTurn(() => (order.push("first"), { ok: true as const }), busy);
  const second = turns.inTurn(() => (order.push("second"), { ok: true as const }), busy);
  const ticks = await new Promise<number>((resolve) => {
    let n = 0;
    const tick = setInterval(() => (n += 1), 10);
    setTimeout(() => (clearInterval(tick), resolve(n)), 150);
  });
  assert.ok(ticks >= 5, `the program wasn't held up while it waited (${ticks} ticks in 150 ms)`);
  assert.deepEqual(order, [], "nothing written while the file is busy");
  other.exec("ROLLBACK");
  await Promise.all([first, second]);
  assert.deepEqual(order, ["first", "second"]);

  // Held for longer than the wait: it gives up, and the write never runs.
  other.exec("BEGIN IMMEDIATE");
  let ran = false;
  const started = Date.now();
  const answer = await turns.inTurn(() => ((ran = true), { ok: true as const }), busy);
  assert.deepEqual(answer, { ok: false, message: FILE_STAYED_BUSY });
  assert.equal(ran, false, "nothing was changed");
  assert.ok(Date.now() - started >= 380, "it waited its turn first");
  other.exec("ROLLBACK");
  other.close();
});

test("in the window: a tick while the file is busy says it is waiting, the app stays usable, and the change is made once it is free", async (t) => {
  const { app, page, store } = await launchApp(t, {
    prepare: (s) => {
      s.addTask(CLI, { title: "Water the plants", due: TODAY });
      s.addTask(CLI, { title: "Call the bank", due: TODAY });
    },
  });
  await firstDrawn(page);
  const other = new DatabaseSync(store.file);
  t.after(() => other.isOpen && other.close());

  other.exec("BEGIN IMMEDIATE");
  await rowOf(page, 1).locator(".row-done").click();
  const asked = Date.now();
  await noticeSays(page, WAITING_FOR_FILE);
  const after = Date.now() - asked;
  assert.ok(after >= 700 && after < 2_500, `said after about a second (${after} ms)`);
  // The app isn't frozen while it waits: its main process answers at once.
  const answered = Date.now();
  await app.evaluate(() => 1);
  assert.ok(Date.now() - answered < 1_000, "the main process answers while the file is busy");
  assert.equal(store.getTask(CLI, 1).status, "open", "not yet");
  other.exec("ROLLBACK");
  await storeHas(store, 1, (x) => x.status === "done", "the tick, once the file is free");
  await noticeSays(page, 'Marked "Water the plants" done.');

  // A change with no notice of its own says the wait is over.
  await openTask(page, 2);
  other.exec("BEGIN IMMEDIATE");
  await page.locator("#detail-fields .edit-notes").fill("Ask about the fee.");
  await page.locator("#detail-fields .edit-notes").blur();
  await noticeSays(page, WAITING_FOR_FILE);
  other.exec("ROLLBACK");
  await storeHas(store, 2, (x) => x.notes === "Ask about the fee.", "the notes, once the file is free");
  await noticeSays(page, FILE_FREE_AGAIN);
  other.close();
});
