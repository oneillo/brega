// Some trail lines the store writes are read back by the window, which tells
// the app's words from what an agent or the person wrote by the start of the
// line (src/renderer/trail/words.ts). Those lines are stored for good, so
// their words never change: a reworded line would leave every older line in
// someone's file unread. This test writes each such line through the store and
// checks the window's own reader still splits it.
import test from "node:test";
import assert from "node:assert/strict";
import { changedPieces, splitLine } from "../src/renderer/trail/words.ts";
import type { TaskId } from "../src/store/index.ts";
import { ownSession, scratchStore, window } from "./helpers/store-setup.ts";

const OWN = "Their own words: with a colon, and \"quotes\".";

test("the window splits every line the store writes with someone's own words in it", (t) => {
  const { store } = scratchStore(t);
  const cases: { kind: string; app: string; write: (id: TaskId) => void }[] = [
    { kind: "done", app: "Marked it done.", write: (id) => store.finishTask(ownSession, id, OWN) },
    { kind: "dropped", app: "Dropped it.", write: (id) => store.dropTask(ownSession, id, OWN) },
    { kind: "handed_back", app: "Handed back to you.", write: (id) => store.handBack(ownSession, id, OWN) },
  ];
  for (const { kind, app, write } of cases) {
    const { id } = store.addTask(window, { title: kind });
    write(id);
    const line = store.trail(window, id).at(-1)!;
    assert.equal(line.kind, kind);
    assert.deepEqual(splitLine(line), { app, own: OWN }, `the window no longer reads the store's "${kind}" line: stored words are never reworded`);
  }
});

test("the window finds the titles and the old notes in every line the store writes about them", (t) => {
  const { store } = scratchStore(t);
  const task = store.addTask(window, { title: 'An "old" title', notes: "First notes." });

  store.updateTask(ownSession, task.id, { title: "A new title", notes: "Second notes." });
  const changed = store.trail(window, task.id).at(-1)!;
  const { pieces, titleBefore } = changedPieces(changed.text, "A new title");
  assert.equal(titleBefore, 'An "old" title', `the window no longer reads the store's title line: stored words are never reworded`);
  assert.deepEqual(
    pieces.filter((p) => p.kind !== "app").map((p) => [p.kind, p.text]),
    [["title", 'An "old" title'], ["title", "A new title"], ["notes", "First notes."]],
    `the window no longer reads the store's title and notes line: stored words are never reworded`,
  );

  store.updateTask(ownSession, task.id, { notes: "" });
  const cleared = changedPieces(store.trail(window, task.id).at(-1)!.text, "A new title");
  assert.deepEqual(
    cleared.pieces.filter((p) => p.kind === "notes").map((p) => p.text),
    ["Second notes."],
    `the window no longer reads the store's line for cleared notes: stored words are never reworded`,
  );
});
