// Batch 34, item 2: reminders waiting for the person's OK, as the main process
// gives them to Review (src/main/views.ts) and answers Approve, Dismiss and
// Undo (src/main/review.ts, reminderAnswers). Made by a run nobody watched
// through the store's addReminder; Approve goes to the stand-in for Reminders,
// never the real one, and nothing asks macOS for access.
// - Review holds them in "Waiting for your OK" beside the waiting tasks,
//   newest first, counted on the Review tab and in the group.
// - Each carries its list's name as Settings keeps it, or none once Settings
//   names another list; whether its time passed; what its run was working on.
// - Approve sends exactly what the view showed, then it leaves Brega; one the
//   session changed since is refused as changed, and nothing is sent.
// - A send that fails stays waiting, with the reason in one line.
// - Dismiss takes it out; Undo puts back the copy the main process kept, by
//   number alone; anything else the window might send is refused.
import test, { type TestContext } from "node:test";
import assert from "node:assert/strict";
import { reminderAnswers, KEPT_FOR_UNDO } from "../src/main/review.ts";
import { writeChosenLists } from "../src/main/reminder-lists.ts";
import { buildView, reminderPassed } from "../src/main/views.ts";
import { openBridge } from "../src/reminders/bridge.ts";
import { readChosenLists } from "../src/reminders/types.ts";
import { waitingReminders } from "../src/store/approve.ts";
import { changeReminder } from "../src/store/reminders.ts";
import { addDays, today as todayOf } from "../src/store/index.ts";
import { CANT_BRING_BACK, NOT_WAITING } from "../src/renderer/waiting/words.ts";
import { fakeClock, MINUTE, scratchStore, window as YOU } from "./helpers/store-setup.ts";
import { picked, UNREACHED, unwatchedRunOn, waitingReminder } from "./helpers/waiting-reminders.ts";

const REVIEW = { tab: "review" } as const;

/** A store on a data folder with both lists picked, the stand-in for Reminders, and Review's answers. */
function setUp(t: TestContext) {
  const clock = fakeClock(new Date(2026, 11, 3, 9, 0));
  const { store, folder } = scratchStore(t, { clock });
  // The stand-in for Reminders (remindersStandIn), with both lists picked.
  const { reminders, personal, shared } = picked(t, folder);
  const lists = () => readChosenLists(folder);
  const answer = reminderAnswers(store, () => openBridge(folder, { ...process.env, ...reminders.env }), lists);
  const view = (now = clock()) => buildView(store, YOU, REVIEW, now, lists);
  return { store, folder, clock, reminders, personal, shared, lists, answer, view };
}

const waitingGroup = (view: ReturnType<ReturnType<typeof setUp>["view"]>) => view.groups.find((g) => g.key === "waiting")!;

test("Review holds waiting reminders beside the waiting tasks, newest first, each with its list's name, and counts them", async (t) => {
  const { store, clock, view, personal, shared } = setUp(t);
  const run = unwatchedRunOn(store, "Plan the family week");
  const cake = await waitingReminder(store, run, "personal", { title: "Pick up the cake", note: "From the bakery on Main St.", day: "2026-12-04", time: "17:00" });
  clock.advance(MINUTE);
  const passports = store.addTask(run, { title: "Renew both passports" });
  clock.advance(MINUTE);
  const pool = await waitingReminder(store, run, "shared", { title: "Pool closes early", day: "2026-12-05" });

  const v = view();
  const group = waitingGroup(v);
  assert.deepEqual(group.rows.map((r) => r.id), [passports.id], "the waiting task is a task row");
  assert.deepEqual(group.reminders?.map((r) => r.title), ["Pool closes early", "Pick up the cake"], "newest first");
  assert.equal(group.total, 3, "the group counts both kinds");
  assert.equal(v.reviewCount, 3, "and so does the Review tab");
  // On the other tabs too, so the count never changes with the tab.
  assert.equal(buildView(store, YOU, { tab: "tasks", whose: "all", showDeferred: false }, clock()).reviewCount, 3);

  const [poolRow, cakeRow] = group.reminders!;
  assert.equal(cakeRow!.listName, personal.name);
  assert.equal(poolRow!.listName, shared.name);
  assert.equal(cakeRow!.role, "personal");
  assert.equal(cakeRow!.note, "From the bakery on Main St.");
  assert.equal(cakeRow!.day, "2026-12-04");
  assert.equal(cakeRow!.time, "17:00");
  assert.equal(cakeRow!.startedFor, "Plan the family week", "what its run was working on");
  assert.equal(cakeRow!.by.agent, "writer");
  assert.equal(cakeRow!.id, cake.id);
  assert.equal(poolRow!.id, pool.id);
  assert.equal(cakeRow!.passed, false);
  assert.equal(cakeRow!.sendFailure, null);
});

test("a reminder's list shows by the name Settings keeps, and as changed once Settings names another list or none", async (t) => {
  const { store, view, folder, reminders } = setUp(t);
  const run = unwatchedRunOn(store);
  await waitingReminder(store, run, "personal", { title: "Call the plumber" });
  // Renamed in Reminders, and Settings has seen the new name.
  reminders.renameList("list-1", "Errands and chores");
  writeChosenLists(folder, { ...readChosenLists(folder), personal: { id: "list-1", name: "Errands and chores" } });
  assert.equal(waitingGroup(view()).reminders![0]!.listName, "Errands and chores");
  // The person picks another personal list: it can't go where it was meant to.
  const other = reminders.addList("Groceries");
  writeChosenLists(folder, { ...readChosenLists(folder), personal: other });
  assert.equal(waitingGroup(view()).reminders![0]!.listName, null);
  writeChosenLists(folder, { ...readChosenLists(folder), personal: null });
  assert.equal(waitingGroup(view()).reminders![0]!.listName, null, "None in Settings");
});

test("a reminder's time has passed once its day is over, or its time today went by; a day alone passes at its end", () => {
  const at = new Date(2026, 11, 3, 9, 30);
  assert.equal(reminderPassed({ day: null, time: null }, at), false);
  assert.equal(reminderPassed({ day: "2026-12-02", time: null }, at), true, "yesterday");
  assert.equal(reminderPassed({ day: "2026-12-03", time: null }, at), false, "today, no time");
  assert.equal(reminderPassed({ day: "2026-12-03", time: "09:00" }, at), true, "earlier today");
  assert.equal(reminderPassed({ day: "2026-12-03", time: "09:30" }, at), false, "this minute");
  assert.equal(reminderPassed({ day: "2026-12-03", time: "10:00" }, at), false, "later today");
  assert.equal(reminderPassed({ day: "2026-12-04", time: "08:00" }, at), false, "tomorrow");
});

test("a reminder whose time passed while it waited says so in the view", async (t) => {
  const { store, view } = setUp(t);
  const run = unwatchedRunOn(store);
  await waitingReminder(store, run, "personal", { title: "Take the bins out", day: "2026-12-03", time: "08:00" });
  assert.equal(waitingGroup(view()).reminders![0]!.passed, true);
  assert.equal(waitingGroup(view(new Date(2026, 11, 3, 7, 0))).reminders![0]!.passed, false);
});

test("Approve sends what the view showed to the list it was for, and it leaves Brega; nothing asks for access", async (t) => {
  const { store, view, answer, reminders, personal } = setUp(t);
  const run = unwatchedRunOn(store);
  await waitingReminder(store, run, "personal", { title: "Pick up the cake", note: "From the bakery.", day: "2026-12-04", time: "17:00" });
  const shown = waitingGroup(view()).reminders![0]!;
  const result = await answer({ op: "approve-reminder", id: shown.id, seen: shown.updatedAt });
  assert.deepEqual(result, { ok: true, message: `Sent "Pick up the cake" to Reminders, in ${personal.name}.` });
  const inReminders = reminders.state().reminders[personal.id]!;
  assert.deepEqual(
    inReminders.map(({ title, note, day, time }) => ({ title, note, day, time })),
    [{ title: "Pick up the cake", note: "From the bakery.", day: "2026-12-04", time: "17:00" }],
  );
  assert.deepEqual(waitingReminders(store, YOU), [], "it left Brega");
  assert.equal(view().reviewCount, 0);
  assert.ok(!reminders.calls().some((c) => c.op === "ask_for_access"), "Approve never asks macOS for access");
});

test("Approve of one its session changed since the view showed it is refused as changed, and nothing is sent", async (t) => {
  const { store, view, answer, reminders, clock } = setUp(t);
  const run = unwatchedRunOn(store);
  const added = await waitingReminder(store, run, "personal", { title: "Buy milk" });
  const shown = waitingGroup(view()).reminders![0]!;
  clock.advance(MINUTE);
  await changeReminder(store, UNREACHED, run, null, `R-${added.id}`, { title: "Buy milk and eggs" });
  const result = await answer({ op: "approve-reminder", id: shown.id, seen: shown.updatedAt });
  assert.equal(result.ok, false);
  assert.equal(!result.ok && result.changed, true);
  assert.match(result.message ?? "", /changed since you opened it, so nothing was sent/);
  assert.deepEqual(reminders.calls().filter((c) => c.op === "add"), [], "nothing was sent");
  const now = waitingGroup(view()).reminders![0]!;
  assert.equal(now.title, "Buy milk and eggs", "the view now has the new text");
  // Approved as now shown, it goes.
  assert.equal((await answer({ op: "approve-reminder", id: now.id, seen: now.updatedAt })).ok, true);
  assert.equal(reminders.state().reminders["list-1"]![0]!.title, "Buy milk and eggs");
});

test("a send that fails stays waiting, with the reason in one line: access off, the list gone, Settings naming another list", async (t) => {
  const { store, view, answer, reminders, folder } = setUp(t);
  const run = unwatchedRunOn(store);
  await waitingReminder(store, run, "personal", { title: "Book the dentist" });
  const tryIt = async () => {
    const shown = waitingGroup(view()).reminders![0]!;
    const result = await answer({ op: "approve-reminder", id: shown.id, seen: shown.updatedAt });
    const after = waitingGroup(view()).reminders;
    assert.equal(result.ok, false);
    assert.equal(after?.length, 1, "it still waits");
    const reason = after![0]!.sendFailure;
    assert.ok(reason, "with its reason");
    assert.doesNotMatch(reason!, /\n/, "in one line");
    assert.ok(result.message.startsWith(`Couldn't send "Book the dentist". `), result.message);
    assert.ok(result.message.includes(reason!), "the notice says the same reason");
    return reason!;
  };
  reminders.setAccess("denied");
  assert.match(await tryIt(), /access/i);
  reminders.setAccess("allowed");
  reminders.deleteList("list-1");
  assert.match(await tryIt(), /gone/i);
  const other = reminders.addList("Groceries");
  writeChosenLists(folder, { ...readChosenLists(folder), personal: other });
  assert.match(await tryIt(), /list/i);
  assert.equal(waitingGroup(view()).reminders![0]!.listName, null);
  assert.ok(!reminders.calls().some((c) => c.op === "ask_for_access"), "nothing asked for access");
  assert.deepEqual(reminders.state().reminders[other.id], [], "nothing reached the list Settings names now");
});

test("Dismiss takes it out, and Undo puts back the copy the main process kept, by its number alone", async (t) => {
  const { store, view, answer, reminders } = setUp(t);
  const run = unwatchedRunOn(store);
  await waitingReminder(store, run, "shared", { title: "Pool closes early", note: "At 5 on Friday.", day: "2026-12-05" });
  const shown = waitingGroup(view()).reminders![0]!;
  assert.deepEqual(await answer({ op: "dismiss-reminder", id: shown.id }), { ok: true });
  assert.equal(view().reviewCount, 0, "it left Review");
  assert.deepEqual(waitingReminders(store, YOU), []);
  assert.deepEqual(await answer({ op: "undo-dismiss-reminder", id: shown.id }), { ok: true });
  const back = waitingGroup(view()).reminders![0]!;
  assert.deepEqual({ ...back }, { ...shown }, "back as it was");
  // Undo twice: nothing more to bring back.
  assert.deepEqual(await answer({ op: "undo-dismiss-reminder", id: shown.id }), { ok: false, code: "not_found", message: CANT_BRING_BACK });
  assert.deepEqual(reminders.calls(), [], "neither reached Reminders");
});

test("Undo brings back only what this window dismissed, and only the latest few", async (t) => {
  const { store, view, answer } = setUp(t);
  // A number the window never dismissed.
  assert.deepEqual(await answer({ op: "undo-dismiss-reminder", id: 1 }), { ok: false, code: "not_found", message: CANT_BRING_BACK });
  const ids: number[] = [];
  for (let i = 0; i <= KEPT_FOR_UNDO; i++) ids.push((await waitingReminder(store, unwatchedRunOn(store, `Task ${i}`), "personal", { title: `Reminder ${i}` })).id);
  for (const id of ids) assert.equal((await answer({ op: "dismiss-reminder", id })).ok, true);
  assert.equal((await answer({ op: "undo-dismiss-reminder", id: ids[0]! })).ok, false, "the oldest is no longer kept");
  assert.equal((await answer({ op: "undo-dismiss-reminder", id: ids.at(-1)! })).ok, true, "the latest is");
  assert.equal(view().reviewCount, 1);
});

test("Approve or Dismiss of one that isn't waiting says so, and shapes the window doesn't send are refused", async (t) => {
  const { store, answer, view } = setUp(t);
  const run = unwatchedRunOn(store);
  await waitingReminder(store, run, "personal", { title: "Water the plants" });
  const shown = waitingGroup(view()).reminders![0]!;
  assert.deepEqual(await answer({ op: "approve-reminder", id: shown.id + 1, seen: shown.updatedAt }), { ok: false, code: "not_found", message: NOT_WAITING });
  assert.equal((await answer({ op: "dismiss-reminder", id: shown.id + 1 })).ok, false);
  const NOT_REVIEW = { ok: false, code: "invalid", message: "That isn't something Review does." };
  for (const bad of [
    { op: "approve-reminder", id: shown.id },
    { op: "approve-reminder", id: shown.id, seen: shown.updatedAt, title: "Something else" },
    { op: "approve-reminder", id: "1", seen: shown.updatedAt },
    { op: "approve-reminder", id: shown.id, seen: "x".repeat(41) },
    { op: "dismiss-reminder", id: -1 },
    { op: "undo-dismiss-reminder", id: shown.id, reminder: { title: "Words of the page's own" } },
    null,
    "approve-reminder",
  ]) {
    assert.deepEqual(await answer(bad), NOT_REVIEW, JSON.stringify(bad));
  }
  assert.equal(view().reviewCount, 1, "nothing changed");
});

test("a reminder from a run nobody watched never shows outside Review, and Review without one is as before", async (t) => {
  const { store, view, clock } = setUp(t);
  const plain = view();
  assert.equal(waitingGroup(plain).reminders?.length, 0);
  assert.equal(waitingGroup(plain).total, 0);
  const run = unwatchedRunOn(store);
  await waitingReminder(store, run, "personal", { title: "Feed the cat", day: addDays(todayOf(clock()), 1) });
  for (const request of [{ tab: "tasks", whose: "all", showDeferred: true }, { tab: "done" }, { search: "Feed the cat" }] as const) {
    const v = buildView(store, YOU, request, clock());
    assert.ok(v.groups.every((g) => (g.reminders ?? []).length === 0), JSON.stringify(request));
  }
});
