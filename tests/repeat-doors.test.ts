// Finishing a repeating task through the connector and the command line:
// each makes the next one (the store does it, so they agree with the
// window), and says which it is and when, in plain words. The window's own
// door is repeat-window.test.ts's.
import test from "node:test";
import assert from "node:assert/strict";
import { addDays, STATUSES, today as todayOf, type Store } from "../src/store/index.ts";
import { shortDay } from "../src/store/repeat.ts";
import { EM_DASH, storeIn, tasks, tasksJson } from "./helpers/cli-run.ts";
import { connect, YOU } from "./helpers/connector-client.ts";
import { scratchFolder } from "./helpers/scratch.ts";

const DAILY = { every: "day", interval: 1, weekdays: null } as const;

/** What the next one's line says when a daily task due today is done today (the programs run on the real clock). */
function nextLine(ref: string): string {
  const today = todayOf(new Date());
  return `The next one is ${ref}, due ${shortDay(addDays(today, 1), today)} (it repeats every day).`;
}

const count = (store: Store) => store.listTasks(YOU, { status: [...STATUSES], deferred: true }).length;

test("the connector's finish_task makes the next one and names it; its description says so", async (t) => {
  const data = scratchFolder(t);
  const store = storeIn(t, data);
  const today = todayOf(new Date());
  const task = store.addTask(YOU, { title: "Stretch", due: today, repeat: DAILY });
  const once = store.addTask(YOU, { title: "Once", due: today });

  const c = await connect(t, data);
  const finish = (await c.request("tools/list")).result.tools.find((x: { name: string }) => x.name === "finish_task");
  assert.match(finish.description, /A repeating task makes its next one, for the person, on its next day; the answer names it\./);
  assert.ok(!finish.description.includes(EM_DASH));

  const done = await c.call("finish_task", { id: task.ref, note: "Did it" });
  assert.equal(done.isError, false, done.text);
  assert.equal(done.text.split("\n")[0], `T-1 is done. ${nextLine("T-3")}`);
  assert.equal(done.data.status, "done");
  const next = store.getTask(YOU, 3);
  assert.deepEqual([next.title, next.due, next.who, next.origin.kind], ["Stretch", addDays(today, 1), null, "app"]);

  // A task that doesn't repeat says only that it is done.
  assert.equal((await c.call("finish_task", { id: once.ref })).text.split("\n")[0], "T-2 is done.");
  // Brought back and done again: no second next one, and nothing said of one.
  store.restoreTask(YOU, task.id);
  assert.equal((await c.call("finish_task", { id: task.ref })).text.split("\n")[0], "T-1 is done.");
  assert.equal(count(store), 3);
  await c.close();
});

test("a session the app started finishes its repeating task: the next one is made and named, but isn't the session's", async (t) => {
  const data = scratchFolder(t);
  const store = storeIn(t, data);
  const today = todayOf(new Date());
  const task = store.addTask(YOU, { title: "Weekly digest", due: today, repeat: DAILY });
  const { token } = store.startSession(YOU, task.id, "writer");

  const c = await connect(t, data, { TASKS_SESSION_TOKEN: token });
  const done = await c.call("finish_task", { id: task.ref, note: "Sent" });
  assert.equal(done.text.split("\n")[0], `T-1 is done. ${nextLine("T-2")}`);
  const next = store.getTask(YOU, 2);
  assert.deepEqual([next.who, next.suggestedAgent, next.toReview], [null, "writer", false], "yours, with Writer suggested");
  const read = await c.call("read_task", { id: "T-2" });
  assert.equal(read.isError, true, "the session can't reach it: it is only for its own task");
  await c.close();
});

test("tasks done makes the next one and says which it is and when", (t) => {
  const data = scratchFolder(t);
  const store = storeIn(t, data);
  const today = todayOf(new Date());
  store.addTask(YOU, { title: "Stretch", due: today, repeat: DAILY });
  store.addTask(YOU, { title: "Once" });

  const ran = tasks(data, ["done", "T-1", "--note", "Did it"]);
  assert.equal(ran.code, 0, ran.err);
  assert.equal(ran.out, `Done: T-1 Stretch\n${nextLine("T-3")}\n`);
  assert.equal(ran.err, "");
  assert.deepEqual([store.getTask(YOU, 3).title, store.getTask(YOU, 3).due], ["Stretch", addDays(today, 1)]);

  assert.equal(tasks(data, ["done", "T-2"]).out, "Done: T-2 Once\n", "a task that doesn't repeat says only that");

  // As JSON, the task as it is, for programs; the next one is made all the same. Done a day early, the one after is a day later.
  const json = tasksJson(data, ["done", "T-3"]);
  assert.equal(json.ref, "T-3");
  assert.equal(store.getTask(YOU, 4).due, addDays(today, 2));

  // The trail in `tasks show` says where the next one came from.
  const shown = tasks(data, ["show", "T-4"]).out;
  assert.match(shown, /the app: Made this task, the next one after T-3 \(it repeats every day\)\./);
});
