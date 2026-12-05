// F12 (Batch 11, item 4), in the main process: a run nobody watched that
// changed a task (its title, notes or anything else) turns the task's links
// off until the person edits it in the window or reopens it. (A run can't change a
// task that waits for the person's OK, so approving never follows such a change.) The main
// process works this out from the trail at every click, whatever the window
// sends, so it holds after a restart. A run that only wrote on the trail
// changed no words a link comes from, so it leaves them on.
// Every open goes through the stand-in for `open`: nothing real opens.
import test from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import type { TestContext } from "node:test";
import { HANDOFF_STARTER } from "../src/launch/handoffs.ts";
import { detailLinks, openLink, type LinkPlaces } from "../src/main/links.ts";
import { HELP_BODY } from "../src/renderer/help/page.ts";
import { openStore, type Actor, type Store } from "../src/store/index.ts";
import { standIns } from "./helpers/launch-standins.ts";
import { asSession, cli as CLI, scratchStore, window as YOU } from "./helpers/store-setup.ts";
import { unwatchedRun } from "./security-window-helpers.ts";

const PAGE = "https://example.com/statements";
const INLINE = "https://example.com/bank";
const NOTES = `Forward the statements.\n${PAGE}\nThe bank: ${INLINE}`;
const OFF = { ok: false, code: "invalid", message: "A run nobody watched changed this task. Links are off until you edit it." };

function setUp(t: TestContext) {
  const { store, folder } = scratchStore(t);
  const stand = standIns(t);
  const places: LinkPlaces = { home: null, corillo: null, open: () => stand.open };
  const opened = () => stand.openCalls().map((c) => c.args);
  /** Whether each of the task's two links opens now: what the main process answers at a click. */
  const answers = async (on: Store, id: number) => [await openLink(on, id, PAGE, places), await openLink(on, id, INLINE, places)];
  /** The links the task's details carry, and whether the run has them off. */
  const detail = (on: Store, id: number) => {
    const { links, linksOff } = detailLinks(on.getTask(YOU, id), on.trail(YOU, id), places);
    return { links: links.map((l) => l.target), linksOff };
  };
  return { store, folder, places, opened, answers, detail };
}

/** A hand-off nobody watched that rewrites its own task's notes and hands it back. */
function rewrittenAndHandedBack(store: Store): number {
  const u = unwatchedRun(store);
  store.updateTask(u.run, u.inbox.id, { notes: NOTES });
  store.handBack(u.run, u.inbox.id, "Back to you.");
  store.endSession(HANDOFF_STARTER, u.session.id);
  return u.inbox.id;
}

test("a run nobody watched that changed its task: the main process opens none of its links, after a restart too, until you edit the task in the window", async (t) => {
  const { store, folder, opened, answers, detail } = setUp(t);
  const id = rewrittenAndHandedBack(store);

  assert.deepEqual(detail(store, id), { links: [], linksOff: true }, "the details carry no links, and say why");
  assert.deepEqual(await answers(store, id), [OFF, OFF]);

  // Read again by another program on the same file, as after a restart: nothing kept in memory decides it.
  const again = openStore(join(folder, "tasks.db"));
  t.after(() => again.close());
  assert.deepEqual(await answers(again, id), [OFF, OFF], "after a restart");

  // A change at the command line isn't the person's edit in the window: an agent in a session can run it too.
  store.updateTask(CLI, id, { title: "Sort the inbox, then the bank" });
  assert.deepEqual(await answers(store, id), [OFF, OFF], "a change at the command line leaves them off");
  assert.deepEqual(opened(), [], "nothing opened");

  // The person's edit in the window, of any part: they are back.
  store.updateTask(YOU, id, { title: "Forward the bank statements" });
  assert.deepEqual(detail(store, id), { links: [PAGE, INLINE], linksOff: false });
  assert.deepEqual(await answers(store, id), [{ ok: true }, { ok: true }]);
  assert.deepEqual(opened(), [["-u", PAGE], ["-u", INLINE]]);
});

test("reopening a task such a run changed and finished brings its links back", async (t) => {
  const { store, opened, answers, detail } = setUp(t);
  const u = unwatchedRun(store);
  store.updateTask(u.run, u.inbox.id, { notes: NOTES });
  store.finishTask(u.run, u.inbox.id, "Forwarded them.");
  store.endSession(HANDOFF_STARTER, u.session.id);

  assert.deepEqual(detail(store, u.inbox.id).linksOff, true);
  assert.deepEqual(await answers(store, u.inbox.id), [OFF, OFF], "done, and still off");
  store.restoreTask(YOU, u.inbox.id);
  assert.deepEqual(await answers(store, u.inbox.id), [{ ok: true }, { ok: true }], "reopened");
  assert.equal(opened().length, 2);
});

test("a run's change after your edit turns them off again", async (t) => {
  const { store, answers } = setUp(t);
  const u = unwatchedRun(store);
  store.updateTask(u.run, u.inbox.id, { notes: NOTES });
  store.updateTask(YOU, u.inbox.id, { title: "Forward the bank statements" });
  assert.deepEqual(await answers(store, u.inbox.id), [{ ok: true }, { ok: true }], "after your edit");
  store.updateTask(u.run, u.inbox.id, { title: "Forward the statements to the new address" });
  assert.deepEqual(await answers(store, u.inbox.id), [OFF, OFF], "the run changed it again");
});

test("Help says a task a run nobody watched changed has its links off until you edit it", () => {
  const text = HELP_BODY.replace(/<[^>]+>/g, "");
  assert.ok(text.includes("A task waiting for your OK has its links off until you approve it. So does one a run nobody watched changed, until you edit it."));
});

test("a run that only wrote on the trail, or a session you watched that changed the task, leaves the links on", async (t) => {
  const { store, opened, answers, detail } = setUp(t);
  // The notes are yours; the run only writes a line and hands it back.
  const u = unwatchedRun(store);
  store.updateTask(YOU, u.inbox.id, { notes: NOTES });
  store.addTrailLine(u.run, u.inbox.id, "Looked at the statements.");
  store.handBack(u.run, u.inbox.id, "I need your call.");
  store.endSession(HANDOFF_STARTER, u.session.id);
  assert.deepEqual(detail(store, u.inbox.id), { links: [PAGE, INLINE], linksOff: false });
  assert.deepEqual(await answers(store, u.inbox.id), [{ ok: true }, { ok: true }], "a trail line only");

  // A session you started from the window rewrites the notes: you were watching.
  const mine = store.addTask(YOU, { title: "Draft the newsletter" }).id;
  const { session } = store.startSession(YOU, mine, "writer");
  const watched: Actor = asSession(session);
  store.updateTask(watched, mine, { notes: NOTES });
  assert.deepEqual(await answers(store, mine), [{ ok: true }, { ok: true }], "a watched session");
  assert.equal(opened().length, 4);
});
