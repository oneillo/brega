// F12 (Batch 11, item 4), in the window: on a task a run nobody watched
// changed, the link buttons under the title are off, and so are the links in
// its notes. One short line stands where the buttons go and says how to get
// them back. The line above Start already says why on a task the person can start,
// so this one doesn't say it again; on a task they can't start (done, say) it
// says why too. Their edit in the window, or Reopen, brings them back. A run
// that only wrote on the trail leaves them on.
// The app runs hidden on a throwaway folder, with a stand-in for `open`.
import test from "node:test";
import assert from "node:assert/strict";
import type { Page } from "playwright-core";
import { HANDOFF_STARTER } from "../src/launch/handoffs.ts";
import type { Detail } from "../src/window/contract.ts";
import { standIns } from "./helpers/launch-standins.ts";
import { eventually, launchApp } from "./helpers/window.ts";
import { today, unwatchedRun, YOU } from "./security-window-helpers.ts";
import { findAndOpen, openTask, storeHas } from "./window-edit-helpers.ts";

const PAGE = "https://example.com/statements";
const INLINE = "https://example.com/bank";
const NOTES = `Forward the statements.\n${PAGE}\nThe bank: ${INLINE}`;

/** Where the open task's buttons go, and what on it could open a link. */
const shown = (page: Page) =>
  page.evaluate(() => ({
    line: document.querySelector("#detail-fields .open-links .open-off")?.textContent ?? null,
    buttons: document.querySelectorAll("#detail-fields .open-button").length,
    links: document.querySelectorAll("#detail-fields .note-link").length,
    above: [...document.querySelectorAll("#detail-start .start-changed")].map((p) => p.textContent),
  }));

test("a task a run nobody watched changed has its links off, with one line saying how to get them back, until you edit it or reopen it; a run that only wrote leaves them on", async (t) => {
  const stand = standIns(t);
  const ids = { back: 0, done: 0, wrote: 0 };
  const { page, store } = await launchApp(t, {
    env: stand.env(),
    prepare: (s) => {
      // The run rewrote the notes and handed the task back.
      const back = unwatchedRun(s);
      s.updateTask(YOU, back.inbox.id, { due: today() });
      s.updateTask(back.run, back.inbox.id, { notes: NOTES });
      s.handBack(back.run, back.inbox.id, "Back to you.");
      s.endSession(HANDOFF_STARTER, back.session.id);
      ids.back = back.inbox.id;
      // The run rewrote the title and notes and marked it done.
      const done = unwatchedRun(s);
      s.updateTask(done.run, done.inbox.id, { title: "Statements forwarded", notes: NOTES });
      s.finishTask(done.run, done.inbox.id, "Forwarded them.");
      s.endSession(HANDOFF_STARTER, done.session.id);
      ids.done = done.inbox.id;
      // The notes are yours; the run only wrote on the trail.
      const wrote = unwatchedRun(s);
      s.updateTask(YOU, wrote.inbox.id, { due: today(), notes: NOTES });
      s.addTrailLine(wrote.run, wrote.inbox.id, "Looked at the statements.");
      s.handBack(wrote.run, wrote.inbox.id, "I need your call.");
      s.endSession(HANDOFF_STARTER, wrote.session.id);
      ids.wrote = wrote.inbox.id;
    },
  });
  await page.click(".whose-option[data-whose='all']");

  // Handed back: Start's line says why, and the line where the buttons go says how.
  await openTask(page, ids.back);
  await eventually(async () => (await shown(page)).line !== null, 5_000, "the line where the buttons go");
  assert.deepEqual(await shown(page), {
    line: "Links are off until you edit this task.",
    buttons: 0,
    links: 0,
    above: ["A run nobody watched changed this task. Read it before you start it."],
  });
  const detail = (await page.evaluate((id) => window.tasks.detail(id), ids.back)) as Detail;
  assert.deepEqual([detail.links, detail.linksOff], [[], true], "the window is given no links");
  // As the person's click (Playwright's evaluate counts as one): the main process refuses too.
  const answer = await page.evaluate(([id, target]) => window.tasks.openLink(id as number, target as string), [ids.back, PAGE] as const);
  assert.deepEqual(answer, { ok: false, code: "invalid", message: "A run nobody watched changed this task. Links are off until you edit it." });

  // The person's edit in the window: the button and the links in the notes are back, and the button opens the page.
  const title = page.locator("#detail-fields .edit-title");
  await title.fill("Forward the bank statements");
  await title.press("Enter");
  await storeHas(store, ids.back, (x) => x.title === "Forward the bank statements", "the rename");
  await eventually(async () => (await shown(page)).buttons === 1, 5_000, "the button back");
  const after = await shown(page);
  assert.deepEqual([after.line, after.buttons, after.links], [null, 1, 2]);
  assert.deepEqual(stand.openCalls(), [], "nothing opened while they were off");
  await page.click("#detail-fields .open-button");
  await eventually(() => stand.openCalls().length === 1, 5_000, "the page opened");
  assert.deepEqual(stand.openCalls()[0]!.args, ["-u", PAGE]);

  // Only a trail line from the run: on.
  await openTask(page, ids.wrote);
  await eventually(async () => (await shown(page)).buttons === 1, 5_000, "the button");
  assert.equal((await shown(page)).line, null);

  // Done, so no Start and no line above it: this line says why as well. Bring back turns them on.
  await findAndOpen(page, "Statements forwarded", ids.done);
  await eventually(async () => (await shown(page)).line !== null, 5_000, "the line where the buttons go");
  assert.deepEqual(await shown(page), { line: "A run nobody watched changed this task. Links are off until you edit it.", buttons: 0, links: 0, above: [] });
  await page.click("#detail-start .edit-restore");
  await storeHas(store, ids.done, (x) => x.status === "open", "brought back");
  await eventually(async () => (await shown(page)).buttons === 1, 5_000, "the button back");
  assert.equal((await shown(page)).line, null);
});
