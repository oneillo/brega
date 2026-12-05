// A session Brega starts finds its task already in progress: the app marked it
// when it started the session. So that session's own start_work is taken as
// done, with no error and no extra line on the trail (Batch 6). Anyone else
// calling start_work on a task in progress is still told it already is.
import test from "node:test";
import assert from "node:assert/strict";
import { connect, openTestStore, YOU } from "./helpers/connector-client.ts";
import { scratchFolder } from "./helpers/scratch.ts";

test("a started session's own start_work on its task is taken as done", async (t) => {
  const data = scratchFolder(t);
  const store = openTestStore(t, data);
  store.addTask(YOU, { title: "Write the post about the garden" });
  const { token } = store.startSession(YOU, 1, "writer");
  assert.equal(store.getTask(YOU, 1).status, "in_progress", "the app marks the task when it starts the session");
  const lines = store.trail(YOU, 1).length;

  const c = await connect(t, data, { TASKS_SESSION_TOKEN: token });
  const first = await c.call("start_work", { id: "T-1" });
  assert.equal(first.isError, false, `start_work should succeed, got: ${first.text}`);
  assert.match(first.text, /T-1 is in progress/);
  const again = await c.call("start_work", { id: 1 });
  assert.equal(again.isError, false, `a second call should succeed too, got: ${again.text}`);

  assert.equal(store.getTask(YOU, 1).status, "in_progress");
  assert.equal(store.trail(YOU, 1).length, lines, "no line is added: the start is already on the trail");
});

test("anyone else's start_work on a task in progress is still refused", async (t) => {
  const data = scratchFolder(t);
  const store = openTestStore(t, data);
  store.addTask(YOU, { title: "Mine" });
  store.startWork(YOU, 1);
  const own = await connect(t, data, {});
  const result = await own.call("start_work", { id: 1 });
  assert.equal(result.isError, true);
  assert.match(result.text, /already in progress/);
});
