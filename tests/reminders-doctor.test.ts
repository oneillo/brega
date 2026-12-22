// Batch 33, item 1: `tasks doctor`'s Reminders line, read without asking.
// Not set up (no list picked) asks nothing at all; set up, it reads Brega's
// access (never asks for it): allowed, or not allowed with where to turn it
// on. It never names your lists: agents run doctor too. Against the stand-in
// helper, in a throwaway data folder: never the real Reminders.
import test, { type TestContext } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { checkReminders, doctor } from "../src/cli/doctor.ts";
import { ACCESS_AGAIN } from "../src/window/settings.ts";
import { REMINDER_LISTS_FILE, type Access, type ChosenLists } from "../src/reminders/types.ts";
import { EM_DASH } from "./helpers/cli-run.ts";
import { remindersStandIn } from "./helpers/reminders-standin.ts";
import { childEnv, scratchFolder } from "./helpers/scratch.ts";

const SECRET = { personal: { id: "list-1", name: "Secret Errands" }, shared: { id: "list-2", name: "Secret Family" } };

function setUp(t: TestContext, access: Access, lists: Partial<ChosenLists> | null) {
  const data = join(scratchFolder(t), "data");
  mkdirSync(data);
  if (lists) writeFileSync(join(data, REMINDER_LISTS_FILE), JSON.stringify({ personal: null, shared: null, ...lists }));
  const standIn = remindersStandIn(t, { access, lists: ["Secret Errands", "Secret Family"] });
  return { data, standIn, env: childEnv(data, standIn.env) };
}

const WHERE = "System Settings > Privacy & Security > Reminders";

test("no list picked in Settings: not set up, in order, and the helper is never started", async (t) => {
  const { standIn, env } = setUp(t, "allowed", null);
  assert.deepEqual(await checkReminders(env), { inOrder: true, says: "Not set up: no list is picked in Brega's Settings, so nothing goes to Reminders." });
  // A lists file with both None is the same.
  const both = setUp(t, "denied", { personal: null, shared: null });
  assert.equal((await checkReminders(both.env)).inOrder, true);
  assert.deepEqual([...standIn.calls(), ...both.standIn.calls()], []);
});

test("set up and allowed: in order, saying which roles are set, never the lists' names", async (t) => {
  const one = setUp(t, "allowed", { personal: SECRET.personal });
  assert.deepEqual(await checkReminders(one.env), { inOrder: true, says: "Set up, with a personal list, and Brega has access." });
  const both = setUp(t, "allowed", SECRET);
  assert.deepEqual(await checkReminders(both.env), { inOrder: true, says: "Set up, with a personal list and a shared list, and Brega has access." });
  assert.deepEqual([...one.standIn.calls(), ...both.standIn.calls()].map((c) => c.op), ["access", "access"], "it read access, and asked nothing else");
});

test("set up and not allowed: not in order, in plain words, with where to turn it on, and nothing asks", async (t) => {
  const denied = setUp(t, "denied", SECRET);
  const said = await checkReminders(denied.env);
  assert.equal(said.inOrder, false);
  assert.equal(said.says, `Set up, but Brega has no access to Reminders. Turn it on in ${WHERE}.`);

  const fresh = setUp(t, "not_determined", { shared: SECRET.shared });
  const notYet = await checkReminders(fresh.env);
  assert.equal(notYet.inOrder, false);
  // Picking the kept list again changes nothing (it is already picked): the step that asks is "Choose a list…", in Settings' own words.
  assert.equal(notYet.says, `Set up, but ${ACCESS_AGAIN}`);
  assert.equal(ACCESS_AGAIN, "Brega needs access to Reminders again: in Brega's Settings, pick Choose a list… in a list's menu, and allow it when macOS asks.");
  assert.equal(fresh.standIn.state().access, "not_determined", "doctor never asked");

  const managed = setUp(t, "restricted", SECRET);
  assert.deepEqual(await checkReminders(managed.env), { inOrder: false, says: "Set up, but this Mac doesn't let Brega use Reminders: its access is managed, not yours to give." });

  for (const s of [denied, fresh, managed]) assert.deepEqual(s.standIn.calls().map((c) => c.op), ["access"]);
  for (const line of [said.says, notYet.says]) {
    assert.ok(!line.includes("Secret"), "no list's name");
    assert.ok(!line.includes(EM_DASH));
  }
});

test("a helper that can't be asked: not in order, saying why", async (t) => {
  const { standIn, env } = setUp(t, "allowed", SECRET);
  standIn.mode("garbage");
  assert.deepEqual(await checkReminders(env), { inOrder: false, says: "Set up, but Brega couldn't read its access to Reminders: Brega's Reminders helper gave an answer Brega couldn't read." });
  // Under the test runner with no stand-in, the bridge refuses: doctor says so and reaches nothing.
  const { TASKS_REMINDERS_HELPER: _, ...without } = env;
  const refusal = await checkReminders(without);
  assert.equal(refusal.inOrder, false);
  assert.match(refusal.says, /A test must set TASKS_REMINDERS_HELPER to a stand-in/);
});

test("the whole doctor: Reminders is its last line, and a part not in order makes it exit 2", async (t) => {
  const { env } = setUp(t, "denied", SECRET);
  const nowhere = scratchFolder(t);
  const places = { ...env, TASKS_APPS_DIR: nowhere, TASKS_BIN_DIR: nowhere, TASKS_CLAUDE: join(nowhere, "no-claude") };
  const out: string[] = [];
  const io = { out: (text: string) => out.push(text), err: (text: string) => out.push(text) };
  assert.equal(await doctor(places, io, false), 2);
  const lines = out.join("\n").split("\n");
  assert.equal(lines.at(-3), `Reminders: not in order. Set up, but Brega has no access to Reminders. Turn it on in ${WHERE}.`);
  out.length = 0;
  await doctor(places, io, true);
  const json = JSON.parse(out.join("\n"));
  assert.deepEqual(json.parts.at(-1), { part: "reminders", inOrder: false, says: `Set up, but Brega has no access to Reminders. Turn it on in ${WHERE}.` });
  assert.ok(!out.join("\n").includes("Secret"));
});
