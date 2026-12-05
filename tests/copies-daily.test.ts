// The app's daily copy (src/main/copies.ts), with a clock the test moves:
// one when it starts, one when the day changes, at most one a day, the last
// 14 kept, and a copy that fails is logged once a day and never stops it.
// The app itself doing this on start is copies-app.test.ts's.
import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { keepDailyCopies } from "../src/main/copies.ts";
import { copiesFolder } from "../src/store/index.ts";
import { eventually } from "./helpers/window.ts";
import { DAY, scratchStore, window } from "./helpers/store-setup.ts";

const copiesIn = (folder: string) => (existsSync(copiesFolder(folder)) ? readdirSync(copiesFolder(folder)).sort() : []);

test("the app makes the day's copy when it starts, and the next day's once the day changes", async (t) => {
  const { store, clock, folder } = scratchStore(t); // Thursday, Nov 12, 2026, 9:00
  store.addTask(window, { title: "Renew passports" });
  const copies = keepDailyCopies(store, { clock, everyMs: 10 });
  t.after(() => copies.stop());
  assert.deepEqual(copiesIn(folder), ["tasks-2026-11-12.db"], "made at once, on start");

  // A whole, working copy of the file.
  const copy = new DatabaseSync(join(copiesFolder(folder), "tasks-2026-11-12.db"), { readOnly: true });
  assert.equal(copy.prepare("SELECT title FROM tasks").get()!.title, "Renew passports");
  copy.close();

  // Later the same day: nothing more.
  clock.set(new Date(2026, 10, 12, 23, 59));
  await new Promise((resolve) => setTimeout(resolve, 50));
  assert.deepEqual(copiesIn(folder), ["tasks-2026-11-12.db"]);

  // Past midnight: the new day's copy, by itself.
  clock.set(new Date(2026, 10, 13, 0, 1));
  await eventually(() => copiesIn(folder).includes("tasks-2026-11-13.db"), 2_000, "the next day's copy");
  assert.deepEqual(copiesIn(folder), ["tasks-2026-11-12.db", "tasks-2026-11-13.db"]);
});

test("at most one copy a day: once it is made, the store isn't asked again that day", (t) => {
  const { store, clock } = scratchStore(t);
  let asked = 0;
  const counting = { makeDailyCopy: () => (asked++, store.makeDailyCopy()) };
  const copies = keepDailyCopies(counting, { clock, everyMs: 60_000 });
  t.after(() => copies.stop());
  for (let i = 0; i < 5; i++) copies.check();
  assert.equal(asked, 1);
  clock.advance(DAY);
  copies.check();
  copies.check();
  assert.equal(asked, 2);
});

test("it keeps the last 14 copies", (t) => {
  const { store, clock, folder } = scratchStore(t);
  const copies = keepDailyCopies(store, { clock, everyMs: 60_000 });
  t.after(() => copies.stop());
  for (let i = 1; i < 20; i++) {
    clock.advance(DAY);
    copies.check();
  }
  const kept = copiesIn(folder);
  assert.equal(kept.length, 14);
  assert.equal(kept[0], "tasks-2026-11-18.db");
  assert.equal(kept.at(-1), "tasks-2026-12-01.db");
});

test("a copy that fails is logged once a day, never thrown, and made once it can be", (t) => {
  const { store, clock, folder } = scratchStore(t);
  // A file where the copies' folder should be: every copy fails.
  writeFileSync(copiesFolder(folder), "in the way");
  const said: string[] = [];
  let copies: ReturnType<typeof keepDailyCopies> | undefined;
  assert.doesNotThrow(() => (copies = keepDailyCopies(store, { clock, everyMs: 60_000, log: (line) => said.push(line) })));
  t.after(() => copies!.stop());
  assert.equal(said.length, 1);
  assert.match(said[0]!, /^Couldn't make today's copy of your tasks \(.+\)\. Trying again in a minute\.$/);

  // Tried again, quietly, the same day.
  copies!.check();
  copies!.check();
  assert.equal(said.length, 1);

  // A new day that still fails is logged again.
  clock.advance(DAY);
  copies!.check();
  assert.equal(said.length, 2);

  // Once the way is clear, the copy is made and nothing more is said.
  rmSync(copiesFolder(folder));
  copies!.check();
  assert.deepEqual(copiesIn(folder), ["tasks-2026-11-13.db"]);
  copies!.check();
  assert.equal(said.length, 2);
});

test("a store that throws anything at all doesn't stop it", (t) => {
  const said: string[] = [];
  const broken = {
    makeDailyCopy: (): string | null => {
      throw new Error("disk I/O error\nmore detail");
    },
  };
  const copies = keepDailyCopies(broken, { everyMs: 60_000, log: (line) => said.push(line) });
  t.after(() => copies.stop());
  assert.deepEqual(said, ["Couldn't make today's copy of your tasks (disk I/O error). Trying again in a minute."]);
});
