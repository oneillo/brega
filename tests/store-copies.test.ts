// The daily copy of the tasks file: one a day, the newest 14 kept, whole
// and readable, private, and nothing else in the folder touched.
import test from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, readdirSync, statSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { CURRENT_VERSION, fileVersion } from "../src/store/db.ts";
import { copiesFolder, StoreError } from "../src/store/index.ts";
import { fakeClock, scratchStore, window } from "./helpers/store-setup.ts";

const day = (n: number) => `tasks-2026-11-${String(n).padStart(2, "0")}.db`;

test("one copy a day; over 16 days the newest 14 are kept and nothing else in the folder is touched", (t) => {
  const clock = fakeClock(new Date(2026, 10, 1, 12, 0));
  const { store, folder } = scratchStore(t, { clock });
  store.addTask(window, { title: "Keep me" });
  const copies = copiesFolder(folder);
  mkdirSync(copies);
  const others = ["notes.txt", "tasks-old.db", "tasks-2020-01-01.db.bak", "tasks-2020-01-01.db-wal"];
  for (const name of others) writeFileSync(join(copies, name), "not a copy");

  for (let n = 1; n <= 16; n++) {
    clock.set(new Date(2026, 10, n, 12, 0));
    assert.equal(store.makeDailyCopy(), join(copies, day(n)));
    clock.set(new Date(2026, 10, n, 23, 59));
    assert.equal(store.makeDailyCopy(), null, "a second copy the same day");
  }
  const kept = Array.from({ length: 14 }, (_, i) => day(i + 3));
  assert.deepEqual(readdirSync(copies).sort(), [...kept, ...others].sort());
});

test("a copy is the whole file, readable on its own, and private to your user", (t) => {
  const { store, folder } = scratchStore(t);
  store.addTask(window, { title: "First" });
  store.addTask(window, { title: "Second" });
  const path = store.makeDailyCopy()!;
  assert.equal(statSync(copiesFolder(folder)).mode & 0o777, 0o700);
  assert.equal(statSync(path).mode & 0o777, 0o600);
  const copy = new DatabaseSync(path, { readOnly: true });
  t.after(() => copy.close());
  assert.equal(fileVersion(copy), CURRENT_VERSION);
  assert.deepEqual(copy.prepare("SELECT title FROM tasks ORDER BY id").all().map((r) => r.title), ["First", "Second"]);
});

test("a copy can be made while another program is writing, and holds only what was finished", (t) => {
  const { store } = scratchStore(t);
  store.addTask(window, { title: "Finished" });
  const other = new DatabaseSync(store.file);
  t.after(() => other.close());
  other.exec("BEGIN IMMEDIATE");
  other.exec("UPDATE tasks SET title = 'Half way' WHERE id = 1");
  const path = store.makeDailyCopy()!;
  other.exec("ROLLBACK");
  const copy = new DatabaseSync(path, { readOnly: true });
  t.after(() => copy.close());
  assert.equal(copy.prepare("SELECT title FROM tasks").get()!.title, "Finished");
});

test("copies go to another folder if asked, keep as many as asked, and a half-made copy left behind is cleared", (t) => {
  const clock = fakeClock(new Date(2026, 10, 1, 12, 0));
  const { store, folder } = scratchStore(t, { clock });
  const elsewhere = join(folder, "elsewhere");
  mkdirSync(elsewhere);
  const leftOld = join(elsewhere, "tasks-2026-10-01.db.4242.partial");
  const inProgress = join(elsewhere, "tasks-2026-10-02.db.4343.partial");
  writeFileSync(leftOld, "half");
  writeFileSync(inProgress, "half");
  const twoHoursAgo = new Date(Date.now() - 2 * 60 * 60 * 1000);
  utimesSync(leftOld, twoHoursAgo, twoHoursAgo);

  for (let n = 1; n <= 5; n++) {
    clock.set(new Date(2026, 10, n, 12, 0));
    store.makeDailyCopy(elsewhere, 3);
  }
  assert.deepEqual(readdirSync(elsewhere).sort(), [day(3), day(4), day(5), "tasks-2026-10-02.db.4343.partial"].sort());
  assert.throws(() => store.makeDailyCopy(elsewhere, 0), (e: unknown) => e instanceof StoreError && e.code === "invalid");
});
