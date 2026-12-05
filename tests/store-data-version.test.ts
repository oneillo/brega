// The window shows agents' changes without a refresh button by asking the
// store, about once a second, whether another program has written to the file.
import test from "node:test";
import assert from "node:assert/strict";
import { openStore } from "../src/store/index.ts";
import { cli, scratchStore, window } from "./helpers/store-setup.ts";

test("another program's change moves the data version, and nothing else does", (t) => {
  const { store } = scratchStore(t);
  const other = openStore(store.file);
  t.after(() => other.close());

  const start = store.dataVersion();
  assert.equal(store.dataVersion(), start, "asking again, with no change, gives the same number");

  store.addTask(window, { title: "Made through this store" });
  assert.equal(store.dataVersion(), start, "this store's own change doesn't move it");

  other.addTask(cli, { title: "Made by another program" });
  const after = store.dataVersion();
  assert.notEqual(after, start, "another program's change does");

  other.listTasks(cli);
  assert.equal(store.dataVersion(), after, "another program only reading doesn't");
});
