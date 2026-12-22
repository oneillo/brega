// Batch 33, item 2: the two Reminders lists, picked or made in Settings.
// These tests call the main process's part whole (src/main/reminder-lists.ts)
// through the real bridge (src/reminders/bridge.ts), pointed at the stand-in
// for the helper (tests/helpers/reminders-standin.ts): nothing reaches Apple
// Reminders, and nothing asks macOS for anything. The window itself is tried
// in settings-reminders-window.test.ts.
// - Both rows start at None, and looking never asks for access.
// - Access is asked for only on your pick, and only if it was never asked.
// - A pick and a new list are kept by ID, in a private file, written whole.
// - A name changed in Reminders shows and is kept; a list gone shows as gone
//   and stays picked.
// - Refused access, or a helper that fails, says so in one line and keeps
//   the file as it was.
// - Only the row and the pick's own fields are read, and only from Settings.
import test, { type TestContext } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { cleanListName, reminderAnswers, writeChosenLists } from "../src/main/reminder-lists.ts";
import { openBridge } from "../src/reminders/bridge.ts";
import { readChosenLists, REMINDER_LISTS_FILE, type Access } from "../src/reminders/types.ts";
import { ACCESS_AGAIN, LIST_MADE_NOT_SAVED, LIST_NAME_CAP, NAME_TOO_LONG, NO_ACCESS, NO_NAME, NOT_REACHED, NOT_SAVED } from "../src/window/settings.ts";
import { remindersStandIn } from "./helpers/reminders-standin.ts";
import { scratchFolder } from "./helpers/scratch.ts";

const SETTINGS = { senderFrame: { url: "file:///settings.html" } };
const ELSEWHERE = { senderFrame: { url: "file:///index.html" } };

/** A data folder, the stand-in, and Settings' answers on them. */
function setUp(t: TestContext, start: { access?: Access; askAnswer?: Access; lists?: string[] } = {}) {
  const data = scratchFolder(t);
  const reminders = remindersStandIn(t, start);
  const answers = reminderAnswers(
    (caller) => caller.senderFrame?.url === SETTINGS.senderFrame.url,
    () => data,
    () => openBridge(data, reminders.env),
  );
  const file = join(data, REMINDER_LISTS_FILE);
  const bytes = () => (existsSync(file) ? readFileSync(file, "utf8") : null);
  const ops = () => reminders.calls().map((c) => c.op);
  return { data, reminders, answers, file, bytes, ops };
}

test("both rows start at None, and opening doesn't start the helper; with a list picked it asks only whether access is allowed, never for it", async (t) => {
  const s = setUp(t);
  assert.deepEqual(await s.answers.reminders(SETTINGS), { personal: null, shared: null, lists: null, message: null });
  assert.deepEqual(s.ops(), [], "nothing of Reminders' runs before his first pick");
  assert.equal(s.bytes(), null, "no file until he picks");
  // Even with access already allowed, both None starts nothing.
  s.reminders.setAccess("allowed");
  assert.deepEqual((await s.answers.reminders(SETTINGS)).lists, null);
  assert.deepEqual(s.ops(), []);

  // A list picked (say, earlier): your lists fill the menus, still without asking.
  writeChosenLists(s.data, { personal: { id: "list-1", name: "Errands" }, shared: null });
  const shown = await s.answers.reminders(SETTINGS);
  assert.deepEqual(shown.lists?.map((l) => l.name), ["Errands", "Family"]);
  assert.deepEqual(s.ops(), ["access", "all_lists"]);
});

test("a list picked, but access never given (or lost to a new build): one line names the step that asks, in doctor's words", async (t) => {
  const s = setUp(t, { access: "not_determined" });
  writeChosenLists(s.data, { personal: null, shared: { id: "list-2", name: "Family" } });
  const shown = await s.answers.reminders(SETTINGS);
  assert.deepEqual(shown, { personal: null, shared: { id: "list-2", name: "Family", gone: false }, lists: null, message: ACCESS_AGAIN });
  assert.match(ACCESS_AGAIN, /pick Choose a list… in a list's menu/);
  assert.deepEqual(s.ops(), ["access"], "it never asked");
  // That step works: "Choose a list…" asks, and the line goes.
  const asked = await s.answers.chooseList(SETTINGS, "shared", { kind: "ask" });
  assert.equal(asked.message, null);
  assert.deepEqual(asked.shared, { id: "list-2", name: "Family", gone: false });
});

test("'Choose a list…' asks macOS once, then fills the menus; a pick is kept by its ID in a private file", async (t) => {
  const s = setUp(t);
  const asked = await s.answers.chooseList(SETTINGS, "personal", { kind: "ask" });
  assert.deepEqual(s.ops(), ["access", "ask_for_access", "all_lists"]);
  assert.deepEqual(asked.lists?.map((l) => l.name), ["Errands", "Family"]);
  assert.equal(asked.personal, null, "asking picks nothing");
  assert.equal(asked.message, null);

  const family = asked.lists!.find((l) => l.name === "Family")!;
  const picked = await s.answers.chooseList(SETTINGS, "personal", { kind: "list", id: family.id });
  assert.deepEqual(picked.personal, { id: family.id, name: "Family", gone: false });
  assert.equal(picked.shared, null);
  assert.deepEqual(readChosenLists(s.data), { personal: { id: family.id, name: "Family" }, shared: null });
  assert.equal(statSync(s.file).mode & 0o777, 0o600, "only he can read it");
  assert.deepEqual(readdirSync(s.data).filter((f) => f !== REMINDER_LISTS_FILE), [], "no temporary file left beside it");
  assert.equal(s.ops().filter((op) => op === "ask_for_access").length, 1, "asked once, at the first pick");

  // The other row, then None again: None asks nothing.
  const errands = asked.lists!.find((l) => l.name === "Errands")!;
  await s.answers.chooseList(SETTINGS, "shared", { kind: "list", id: errands.id });
  const before = s.ops().length;
  const none = await s.answers.chooseList(SETTINGS, "personal", { kind: "none" });
  assert.equal(none.personal, null);
  assert.deepEqual(readChosenLists(s.data), { personal: null, shared: { id: errands.id, name: "Errands" } });
  assert.ok(!s.ops().slice(before).includes("ask_for_access"));
});

test("a new list is made with the name he typed, kept by its ID; its name is one plain line, capped, checked before anything is asked", async (t) => {
  const s = setUp(t);
  for (const [typed, why] of [
    ["", NO_NAME],
    ["   \n\t ", NO_NAME],
    ["​⁦", NO_NAME],
    ["x".repeat(LIST_NAME_CAP + 1), NAME_TOO_LONG],
  ] as const) {
    const refused = await s.answers.chooseList(SETTINGS, "shared", { kind: "new", name: typed });
    assert.equal(refused.message, why, JSON.stringify(typed));
  }
  assert.ok(!s.ops().some((op) => op === "ask_for_access" || op === "make_list"), "a name refused asks nothing and makes nothing");
  assert.equal(s.bytes(), null);

  const made = await s.answers.chooseList(SETTINGS, "shared", { kind: "new", name: "  Our​  house\r\nhold ‮to do " });
  assert.equal(made.message, null);
  assert.deepEqual(s.ops().slice(-4, -2), ["ask_for_access", "make_list"]);
  const inReminders = s.reminders.state().lists.find((l) => l.id === made.shared?.id);
  assert.equal(inReminders?.name, "Our house hold to do", "one line, the unseen characters out");
  assert.deepEqual(readChosenLists(s.data), { personal: null, shared: { id: inReminders!.id, name: "Our house hold to do" } });
  assert.ok(made.lists?.some((l) => l.id === inReminders!.id), "the new list is in the menus");
  // Emoji keep their joiners; exactly the cap is fine.
  const family = "\u{1F469}\u200d\u{1F469}\u200d\u{1F467} Home";
  assert.deepEqual(cleanListName(family), { name: family });
  assert.deepEqual(cleanListName("é".repeat(LIST_NAME_CAP)), { name: "é".repeat(LIST_NAME_CAP) });
});

test("a name changed in Reminders shows and is kept; a list gone shows as gone and stays picked", async (t) => {
  const s = setUp(t, { access: "allowed" });
  await s.answers.chooseList(SETTINGS, "personal", { kind: "list", id: "list-1" });
  await s.answers.chooseList(SETTINGS, "shared", { kind: "list", id: "list-2" });

  s.reminders.renameList("list-1", "Groceries");
  const renamed = await s.answers.reminders(SETTINGS);
  assert.deepEqual(renamed.personal, { id: "list-1", name: "Groceries", gone: false });
  assert.equal(readChosenLists(s.data).personal?.name, "Groceries", "the file follows the name");

  s.reminders.deleteList("list-2");
  const gone = await s.answers.reminders(SETTINGS);
  assert.deepEqual(gone.shared, { id: "list-2", name: "Family", gone: true });
  assert.deepEqual(readChosenLists(s.data).shared, { id: "list-2", name: "Family" }, "kept until he picks another");
  assert.ok(!gone.lists?.some((l) => l.id === "list-2"));

  // While Reminders can't be read, the names last seen show, and nothing is called gone.
  s.reminders.mode("no answer");
  const unread = await s.answers.reminders(SETTINGS);
  assert.deepEqual([unread.personal, unread.shared], [
    { id: "list-1", name: "Groceries", gone: false },
    { id: "list-2", name: "Family", gone: false },
  ]);
  assert.equal(unread.message, NOT_REACHED);
});

test("refused access says so in one line, with where to turn it on, and keeps nothing; once refused, a pick doesn't ask again", async (t) => {
  const s = setUp(t, { askAnswer: "denied" });
  const refused = await s.answers.chooseList(SETTINGS, "personal", { kind: "ask" });
  assert.equal(refused.message, NO_ACCESS);
  assert.match(NO_ACCESS, /System Settings > Privacy & Security > Reminders/);
  assert.equal(refused.lists, null);
  const again = await s.answers.chooseList(SETTINGS, "personal", { kind: "new", name: "Home" });
  assert.equal(again.message, NO_ACCESS);
  assert.equal(s.ops().filter((op) => op === "ask_for_access").length, 1, "macOS asked once only");
  assert.ok(!s.ops().includes("make_list"));
  assert.equal(s.bytes(), null);

  // Opening says nothing while both rows are None; with a list kept, it says Brega has no access.
  assert.equal((await s.answers.reminders(SETTINGS)).message, null);
  writeChosenLists(s.data, { personal: { id: "list-1", name: "Errands" }, shared: null });
  const open = await s.answers.reminders(SETTINGS);
  assert.equal(open.message, NO_ACCESS);
  assert.deepEqual(open.personal, { id: "list-1", name: "Errands", gone: false });
  // Restricted (a managed Mac) reads the same.
  s.reminders.setAccess("restricted");
  assert.equal((await s.answers.reminders(SETTINGS)).message, NO_ACCESS);
});

test("a helper that fails says so in one line, never throws, and keeps the file as it was", async (t) => {
  const s = setUp(t, { access: "allowed" });
  await s.answers.chooseList(SETTINGS, "personal", { kind: "list", id: "list-1" });
  const kept = s.bytes();
  for (const mode of ["no answer", "garbage"] as const) {
    s.reminders.mode(mode);
    for (const choice of [{ kind: "ask" }, { kind: "list", id: "list-2" }, { kind: "new", name: "Home" }] as const) {
      const said = await s.answers.chooseList(SETTINGS, "personal", choice);
      assert.equal(said.message, NOT_REACHED, `${mode}, ${choice.kind}`);
      assert.deepEqual(said.personal, { id: "list-1", name: "Errands", gone: false });
    }
    assert.equal((await s.answers.reminders(SETTINGS)).message, NOT_REACHED);
    assert.equal(s.bytes(), kept);
  }
  // A file that can't be written: the choice isn't lost, and you are told.
  s.reminders.mode("answers");
  const blocked = scratchFolder(t);
  const answers = reminderAnswers(() => true, () => join(blocked, "not-there"), () => openBridge(s.data, s.reminders.env));
  assert.equal((await answers.chooseList(SETTINGS, "shared", { kind: "list", id: "list-2" })).message, NOT_SAVED);
  assert.match(NOT_SAVED, /Nothing was changed/);
  // A new list made in Reminders, but not kept: it doesn't say nothing changed, since the list is there now.
  const made = await answers.chooseList(SETTINGS, "shared", { kind: "new", name: "Home" });
  assert.equal(made.message, LIST_MADE_NOT_SAVED);
  assert.ok(s.reminders.state().lists.some((l) => l.name === "Home"));
  assert.doesNotMatch(LIST_MADE_NOT_SAVED, /Nothing was changed/);
});

test("only the row and the pick's own fields are read, a list must be one Reminders has now, and only Settings is answered", async (t) => {
  const s = setUp(t, { access: "allowed" });
  // A name sent with a pick is ignored: the name is Reminders' own.
  const picked = await s.answers.chooseList(SETTINGS, "personal", { kind: "list", id: "list-1", name: "Not its name", extra: true } as never);
  assert.deepEqual(readChosenLists(s.data).personal, { id: "list-1", name: "Errands" });
  assert.equal(picked.personal?.name, "Errands");

  // An ID Reminders doesn't have: nothing is kept.
  const before = s.bytes();
  await s.answers.chooseList(SETTINGS, "shared", { kind: "list", id: "list-99" });
  assert.equal(s.bytes(), before);

  // Not one of the two rows, or not a pick Settings makes: refused before Reminders is asked.
  const asked = s.ops().length;
  for (const [role, choice] of [
    ["family", { kind: "none" }],
    [null, { kind: "none" }],
    ["personal", { kind: "delete" }],
    ["personal", { kind: "list" }],
    ["personal", null],
    ["personal", "none"],
  ] as const) {
    await assert.rejects(() => s.answers.chooseList(SETTINGS, role, choice), JSON.stringify([role, choice]));
  }
  // Another page: refused for both calls.
  await assert.rejects(() => s.answers.reminders(ELSEWHERE));
  await assert.rejects(() => s.answers.chooseList(ELSEWHERE, "personal", { kind: "ask" }));
  assert.equal(s.ops().length, asked, "Reminders never asked");
  assert.equal(s.bytes(), before);
});

test("a broken lists file reads as None and is replaced whole at the next pick", async (t) => {
  const s = setUp(t, { access: "allowed" });
  writeFileSync(s.file, "{ not json");
  assert.deepEqual(await s.answers.reminders(SETTINGS), { personal: null, shared: null, lists: null, message: null });
  assert.deepEqual(s.ops(), [], "both None: the helper isn't started");
  await s.answers.chooseList(SETTINGS, "shared", { kind: "list", id: "list-2" });
  assert.deepEqual(JSON.parse(s.bytes()!), { personal: null, shared: { id: "list-2", name: "Family" } });
});
