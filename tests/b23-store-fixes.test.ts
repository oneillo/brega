// Batch 23's store fixes: a disk that can't share the file gives a plain
// refusal instead of a hang (B23-2); a copy named for a later day than the
// clock's never pushes out real copies (B23-6); an old file with broken
// links is refused and left at its old layout (B23-18).
import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readdirSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { pathToFileURL } from "node:url";
import { fileVersion, upgrade } from "../src/store/db.ts";
import { copiesFolder, openStore, StoreError } from "../src/store/index.ts";
import { childEnv, scratchFolder } from "./helpers/scratch.ts";
import { fakeClock, scratchStore, window } from "./helpers/store-setup.ts";

// B23-2. Run in a child program: if the switch to WAL ever loops again, the
// child is stopped after a few seconds and this test fails, instead of the
// whole run hanging.
const walChild = `
import { DatabaseSync } from "node:sqlite";
const { useWal } = await import(process.argv[1]);
const file = process.argv[2];
// SQLite's own file system with no shared memory, as a network disk gets.
const db = new DatabaseSync("file:" + file + "?vfs=unix-none", { timeout: 300 });
const answer = db.prepare("PRAGMA journal_mode = WAL").get().journal_mode;
let result;
try {
  useWal(db, 300);
  result = { returned: db.prepare("PRAGMA journal_mode").get().journal_mode };
} catch (e) {
  result = { name: e.name, code: e.code, message: e.message };
}
console.log(JSON.stringify({ answer, result }));
`;

const LONG_DASH = String.fromCharCode(0x2014);

test("a file on a disk that can't share it between programs is refused at once, with plain words, instead of spinning for good", (t) => {
  const folder = scratchFolder(t);
  const db = pathToFileURL(join(import.meta.dirname, "../src/store/db.ts")).href;
  const run = spawnSync(process.execPath, ["--input-type=module", "-e", walChild, db, join(folder, "nolock.db")], {
    encoding: "utf8",
    timeout: 8_000,
    env: childEnv(folder),
  });
  assert.equal(run.error, undefined, `the switch to WAL was still running after 8 s: ${String(run.error)}`);
  assert.equal(run.status, 0, run.stderr);
  const { answer, result } = JSON.parse(run.stdout.trim());
  assert.equal(answer, "delete", "SQLite said no to WAL without an error, as on a network disk");
  assert.equal(result.name, "StoreError");
  assert.equal(result.code, "invalid");
  assert.match(result.message, /network disk/);
  assert.match(result.message, /Mac's own disk/);
  assert.ok(!result.message.includes(LONG_DASH));
});

// B23-6. Copies are named for the day on the clock. A clock wrong once, either way, loses no real copy.
const copyNames = (folder: string) => readdirSync(copiesFolder(folder)).sort();

test("a copy named for a later day (the clock was wrong once) is left alone and doesn't take a real copy's place, until its day has passed", (t) => {
  const clock = fakeClock(new Date(2026, 10, 10, 12, 0));
  const { store, folder } = scratchStore(t, { clock });
  store.addTask(window, { title: "Keep me" });
  const copyOn = (date: Date) => {
    clock.set(date);
    store.makeDailyCopy(undefined, 3);
  };
  for (const day of [10, 11, 12]) copyOn(new Date(2026, 10, day, 12, 0));
  copyOn(new Date(2031, 0, 1, 12, 0)); // The clock jumps years ahead once.
  for (const day of [13, 14, 15, 16]) copyOn(new Date(2026, 10, day, 12, 0));
  assert.deepEqual(copyNames(folder), ["tasks-2026-11-14.db", "tasks-2026-11-15.db", "tasks-2026-11-16.db", "tasks-2031-01-01.db"]);

  // Once its day has passed, it is a copy like any other.
  copyOn(new Date(2031, 0, 5, 12, 0));
  assert.deepEqual(copyNames(folder), ["tasks-2026-11-16.db", "tasks-2031-01-01.db", "tasks-2031-01-05.db"]);
});

test("with the clock wrong into the past, no real copy is removed", (t) => {
  const clock = fakeClock(new Date(2026, 10, 10, 12, 0));
  const { store, folder } = scratchStore(t, { clock });
  store.addTask(window, { title: "Keep me" });
  const copyOn = (date: Date) => {
    clock.set(date);
    store.makeDailyCopy(undefined, 3);
  };
  for (const day of [10, 11, 12]) copyOn(new Date(2026, 10, day, 12, 0));
  // A Mac that lost its battery starts in 2001 for a few days.
  for (const day of [1, 2, 3, 4]) copyOn(new Date(2001, 0, day, 12, 0));
  assert.deepEqual(copyNames(folder), [
    "tasks-2001-01-02.db",
    "tasks-2001-01-03.db",
    "tasks-2001-01-04.db",
    "tasks-2026-11-10.db",
    "tasks-2026-11-11.db",
    "tasks-2026-11-12.db",
  ]);

  // The clock is right again: the newest 3 are kept, as always.
  copyOn(new Date(2026, 10, 13, 12, 0));
  assert.deepEqual(copyNames(folder), ["tasks-2026-11-11.db", "tasks-2026-11-12.db", "tasks-2026-11-13.db"]);
});

// B23-18. The check before an upgrade commits is the one thing between a damaged old file and an upgrade that keeps the damage.
test("an old file with a trail line that points at no task is refused, and left at its old layout", (t) => {
  const file = join(scratchFolder(t), "tasks.db");
  const old = new DatabaseSync(file, { enableForeignKeyConstraints: false });
  upgrade(old, file, 1);
  old.exec(`
    INSERT INTO tasks (title, status, origin_kind, origin_via, created_at, updated_at)
      VALUES ('Real one', 'open', 'you', 'window', '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z');
    INSERT INTO trail (task_id, at, by_kind, by_via, kind, text)
      VALUES (1, '2026-01-01T00:00:00.000Z', 'you', 'window', 'made', 'Made this task.');
    INSERT INTO trail (task_id, at, by_kind, by_via, kind, text)
      VALUES (99, '2026-01-01T00:00:00.000Z', 'you', 'window', 'made', 'Made a task that is not there.');
  `);
  old.close();

  assert.throws(
    () => openStore(file),
    (e) => e instanceof StoreError && e.code === "invalid" && /point at nothing, so it was left as it was/.test(e.message),
  );

  const raw = new DatabaseSync(file, { readOnly: true });
  t.after(() => raw.close());
  assert.equal(fileVersion(raw), 1, "still at its old layout");
  assert.equal(raw.prepare("SELECT count(*) AS n FROM trail").get()!.n, 2, "nothing removed");
  assert.equal(raw.prepare("SELECT count(*) AS n FROM sqlite_master WHERE type = 'trigger'").get()!.n, 0, "no step of the upgrade kept");
});
