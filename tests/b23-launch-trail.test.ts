// B23-19: a started agent's first message carries only the end of a long
// trail: the last 20 lines, each cut at 500 characters. The message is one
// of claude's arguments, and the Mac holds about 1 MB of those in all, so a
// long trail sent whole could stop a start.
import test from "node:test";
import assert from "node:assert/strict";
import { firstMessage } from "../src/launch/message.ts";
import { scratchStore, window } from "./helpers/store-setup.ts";

test("B23-19: the first message has the last 20 trail lines, a long one cut at 500 characters", (t) => {
  const { store } = scratchStore(t);
  const { id } = store.addTask(window, { title: "Sort the receipts" });
  const long = `Step 20: ${"x".repeat(491)}${"y".repeat(100)}`;
  for (let n = 1; n <= 30; n++) store.addTrailLine(window, id, n === 20 ? long : `Step ${n}.`);
  const trail = store.trail(window, id);
  assert.ok(trail.length > 30, "the trail is longer than 20 lines");
  const { session } = store.startSession(window, id, "writer");
  const message = firstMessage(store.getTask(window, id), trail, session);

  const head = `Its trail, the last 20 of ${trail.length} lines, oldest first:`;
  assert.ok(message.includes(head), "it says how much of the trail it carries");
  const sent = message.slice(message.indexOf(head) + head.length).split("\n").filter((line) => line.startsWith("- "));
  assert.equal(sent.length, 20, "20 trail lines");
  assert.ok(sent.at(-1)!.endsWith("Step 30."), "the newest line is last");
  assert.ok(!message.includes("Step 10."), "an older line is left out");

  const cutLine = sent.find((line) => line.includes("Step 20: "))!;
  assert.ok(cutLine.endsWith(`Step 20: ${"x".repeat(491)}… (cut here: read the task for the rest)`), "the long line ends at 500 characters");
  assert.ok(!message.includes("y".repeat(10)), "nothing past the 500th character is sent");
});
