// Six promises the window's main side keeps that no test held before
// (Batch 23, B23-21). Each was shown to fail with its guard broken.
// - W5: only Command-Z after your own finish takes back the next one of a
//   repeating task; a plain Bring back leaves it (src/main/ipc.ts, apply).
// - W13: "Writer stopped before it was done" quotes the last line that
//   session wrote, not a line someone else wrote after (ipc.ts, detailOf).
// - W2: what the Task menu acts on is taken only from the app's own page
//   (ipc.ts, the menu-state channel).
// - RV1, RV2, RV4: Review's Clear all takes at most 1,000 tasks, its undo puts
//   back at most 10,000, and each with a time at most 40 characters long
//   (src/main/review.ts). Anything more is "That isn't something Review does."
// The window tests run the real app hidden, on a throwaway folder.
import test from "node:test";
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { reviewAnswer } from "../src/main/review.ts";
import { today as todayOf, type Actor, type SessionRecord } from "../src/store/index.ts";
import type { ChangeResult, Detail } from "../src/window/contract.ts";
import { openTestStore, TEST_AGENTS } from "./helpers/connector-client.ts";
import { scratchFolder } from "./helpers/scratch.ts";
import { eventually, launchApp, ROOT } from "./helpers/window.ts";
import { openTask } from "./window-edit-helpers.ts";
import { ownSession as OWN, window as YOU } from "./helpers/store-setup.ts";

const inSession = (session: SessionRecord): Actor => ({ kind: "started session", via: "connector", session });
const TODAY = todayOf(new Date());
const DAILY = { every: "day", interval: 1, weekdays: null } as const;
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

test("W5: a plain Bring back of a repeating task he finished in the window leaves its next one; only the undo's own mark takes it back", async (t) => {
  const { page, store } = await launchApp(t, {
    prepare: (s) => {
      for (const title of ["Water the plants", "Stretch", "Take the vitamins"]) s.addTask(YOU, { title, due: TODAY, repeat: DAILY });
    },
  });
  const change = (c: unknown) => page.evaluate((c) => window.tasks.change(c as never), c) as Promise<ChangeResult>;
  const open = (title: string) => store.listTasks(YOU).filter((task) => task.title === title);
  // Bring back with no mark, with a mark that is only "yes", and with the undo's own mark.
  const ways: [number, string, Record<string, unknown>, boolean][] = [
    [1, "Water the plants", {}, false],
    [2, "Stretch", { takeBackNext: "yes" }, false],
    [3, "Take the vitamins", { takeBackNext: true }, true],
  ];
  for (const [id, title, mark, takesBack] of ways) {
    const finished = await change({ op: "finish", id });
    assert.equal(finished.ok, true, `${title} finished`);
    const [next] = open(title);
    assert.ok(next && next.id !== id, `${title}: its next one was made`);
    const back = await change({ op: "restore", id, ...mark });
    assert.equal(back.ok, true, `${title} brought back`);
    assert.equal(store.getTask(YOU, id).status, "open", `${title} is open again`);
    assert.equal(store.getTask(YOU, next.id).status, takesBack ? "dropped" : "open", takesBack ? `${title}: the undo took its next one back` : `${title}: its next one is still open`);
  }
});

test("W13: a task its session stopped on quotes that session's last line, not one written after by someone else", async (t) => {
  let id = 0;
  const { page } = await launchApp(t, {
    env: { TASKS_AGENTS_DIR: TEST_AGENTS },
    prepare: (s) => {
      id = s.addTask(YOU, { title: "Write the conference abstract", due: TODAY }).id;
      const session = s.startSession(YOU, id, "writer").session;
      s.setSessionPlace(YOU, session.id, "pane-1");
      s.addTrailLine(inSession(session), id, "Outlined three openings.");
      s.endSession(YOU, session.id);
      // After it stopped: a session you started yourself writes on the task.
      s.addTrailLine(OWN, id, "Looked over the outline from my own session.");
    },
  });
  const detail = (await page.evaluate((id) => window.tasks.detail(id), id)) as Detail;
  assert.ok(detail.stopped, "it shows as stopped");
  assert.equal(detail.stopped.lastLine?.text, "Outlined three openings.");
  await openTask(page, id);
  const top = await page.locator("#detail-start").innerText();
  assert.ok(top.includes("Writer stopped before it was done."), top);
  assert.ok(top.includes("Outlined three openings."), "the pane quotes the session's line");
  assert.ok(!top.includes("my own session"), "and not the line written after");
});

test("W2: the Task menu's items change only for the app's own page, never for another page with the app's bridge", async (t) => {
  const { app, page } = await launchApp(t, { prepare: (s) => void s.addTask(YOU, { title: "Call the plumber", due: TODAY }) });
  const ITEMS = ["close-task", "start", "mark-done", "drop", "defer-tomorrow"];
  const enabled = () => app.evaluate(({ Menu }, ids) => ids.filter((id) => Menu.getApplicationMenu()!.getMenuItemById(id)!.enabled), ITEMS);
  const opened = { open: true, row: true, waiting: false, startOff: false };
  await sleep(500);
  const before = await enabled();
  assert.ok(!before.includes("close-task") && !before.includes("start"), `no task is open, so Close and Start are greyed (${before.join(", ")})`);

  const other = join(scratchFolder(t), "other.html");
  writeFileSync(other, "<!doctype html><title>Other</title><p>Not the app's page.</p>");
  const sent = await app.evaluate(
    async ({ BrowserWindow }, { preload, page, state }) => {
      // Its own in-memory session, so it writes nothing in the app's data folder.
      const w = new BrowserWindow({ show: false, webPreferences: { preload, contextIsolation: true, sandbox: true, partition: "another-page" } });
      try {
        await w.loadFile(page);
        await w.webContents.executeJavaScript(`window.tasks.menuState(${JSON.stringify(state)}); "sent"`);
        // Long enough for the main side to have heard it, before the page goes.
        await new Promise((resolve) => setTimeout(resolve, 500));
        return true;
      } finally {
        w.destroy();
      }
    },
    { preload: join(ROOT, "dist", "preload.cjs"), page: other, state: opened },
  );
  assert.equal(sent, true);
  assert.deepEqual(await enabled(), before, "the other page changed nothing");

  // The same words from the app's own page do change it: the other page's would have, had they been taken.
  await page.evaluate((state) => window.tasks.menuState(state), opened);
  await eventually(async () => (await enabled()).includes("close-task"), 5_000, "the app's own page opens Close");
});

test("RV1, RV2, RV4: Review takes at most 1,000 to clear, 10,000 to put back, and a time of at most 40 characters", (t) => {
  const store = openTestStore(t, scratchFolder(t));
  const NOT_REVIEW = { ok: false, code: "invalid", message: "That isn't something Review does." };
  const ids = (n: number) => Array.from({ length: n }, (_, i) => i + 1);
  const looked = (n: number, at = "2026-11-18T09:00:00.000Z") => ids(n).map((id) => ({ id, updatedAt: at }));
  // At each limit it is taken (nothing matches, so nothing changes); one more is refused.
  assert.equal(reviewAnswer(store, { op: "clear-all", ids: ids(1000) }).ok, true, "1,000 to clear is taken");
  assert.deepEqual(reviewAnswer(store, { op: "clear-all", ids: ids(1001) }), NOT_REVIEW, "1,001 to clear is refused");
  assert.equal(reviewAnswer(store, { op: "back-to-review", looked: looked(10_000) }).ok, true, "10,000 to put back is taken");
  assert.deepEqual(reviewAnswer(store, { op: "back-to-review", looked: looked(10_001) }), NOT_REVIEW, "10,001 to put back is refused");
  assert.equal(reviewAnswer(store, { op: "back-to-review", looked: looked(1, "x".repeat(40)) }).ok, true, "a time of 40 characters is taken");
  assert.deepEqual(reviewAnswer(store, { op: "back-to-review", looked: looked(1, "x".repeat(41)) }), NOT_REVIEW, "a time of 41 characters is refused");
});
