// The seal (Batch 19, item 1): when the tasks move to a new folder, the old
// file's version is set to the seal plus the version it had, in one write.
// A program left open on the old file (an old connector, say) is then
// refused every write, with words it can pass on, and nothing lands there.
// That holds only if every write goes through immediate() in db.ts, which
// reads the version under the lock: these tests call every way the store
// changes the file, the window's own doors included, on a sealed file, and
// fail when a new way is added without being listed here. New code pointed
// at a sealed file refuses it at open, and doctor says what it is.
import test, { type TestContext } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { approveTask } from "../src/store/approve.ts";
import { CURRENT_VERSION, movedWords, SEALED, sealedFile } from "../src/store/db.ts";
import { databaseFile, openStore, StoreError, type Store } from "../src/store/index.ts";
import { clearAllLooked, lookedOf, markForReviewAgain, markLooked } from "../src/store/review.ts";
import { checkTasks } from "../src/cli/doctor.ts";
import { app, asSession, cli, ownSession, scratchStore, window } from "./helpers/store-setup.ts";
import { childEnv, scratchFolder } from "./helpers/scratch.ts";

/** Every row of every table and the layout, to show nothing was written. */
function dump(file: string): string {
  const db = new DatabaseSync(file);
  try {
    const layout = db.prepare("SELECT type, name, sql FROM sqlite_master ORDER BY type, name").all();
    const tables = layout.filter((r) => r.type === "table").map((r) => String(r.name));
    return JSON.stringify([layout, ...tables.map((t) => db.prepare(`SELECT * FROM "${t}" ORDER BY rowid`).all())]);
  } finally {
    db.close();
  }
}

/** Seal a file as the move does: from another connection, the version plus the seal. */
function seal(file: string): void {
  const db = new DatabaseSync(file);
  try {
    const { user_version: v } = db.prepare("PRAGMA user_version").get() as { user_version: number };
    db.exec(`PRAGMA user_version = ${SEALED + v}`);
  } finally {
    db.close();
  }
}

/** Refused with the moved words: from the version read under the lock, or at open for the window's doors, which open the file again (with its folder). */
const isMoved = (e: unknown) =>
  e instanceof StoreError && e.code === "newer_file" && (e.message === movedWords() || /^Your tasks moved to a new folder when Brega was updated, and this program still uses the old one \(.+\), so nothing was changed\. Start this session or program again\.$/.test(e.message));

/** The store's calls that only read, and those that change the file. Every call the store has is in one of the two. */
const READS = ["now", "close", "dataVersion", "getTask", "listTasks", "countTasks", "trail", "cameFrom", "changedByRun", "runTouched", "handedBack", "handoffsDue", "sessionByToken", "sessions"];
const WRITES = [
  "addTask",
  "updateTask",
  "startWork",
  "addTrailLine",
  "finishTask",
  "dropTask",
  "restoreTask",
  "moveTask",
  "handOff",
  "handBack",
  "startSession",
  "setSessionPlace",
  "endSession",
  "makeDailyCopy",
];

/** A store with a task for each kind of change, every one of which would work on a file that isn't sealed. */
function laidOut(t: TestContext) {
  const { store, folder } = scratchStore(t);
  const one = store.addTask(cli, { title: "One", due: "2026-11-12" });
  const two = store.addTask(cli, { title: "Two", due: "2026-11-12" });
  const done = store.finishTask(cli, store.addTask(cli, { title: "Done" }).id);
  const ran = store.startSession(window, store.addTask(cli, { title: "Running" }).id, "claude").session;
  const handoff = store.startSession(app("its time has come"), store.addTask(cli, { title: "Handed off" }).id, "writer").session;
  const waiting = store.addTask(asSession(handoff), { title: "Made with nobody watching" });
  const reviewed = store.finishTask(ownSession, store.addTask(cli, { title: "Finished by an agent" }).id);
  return { store, folder, one, two, done, ran, waiting, reviewed };
}

/** Each change, as [what it is, the call]. */
function changes(f: ReturnType<typeof laidOut>, copies: string): [string, () => unknown][] {
  const { store, one, two, done, ran, waiting, reviewed } = f;
  return [
    ["addTask", () => store.addTask(cli, { title: "New" })],
    ["updateTask", () => store.updateTask(cli, one.id, { title: "One, changed" })],
    ["startWork", () => store.startWork(ownSession, one.id)],
    ["addTrailLine", () => store.addTrailLine(ownSession, one.id, "A note")],
    ["finishTask", () => store.finishTask(cli, one.id, "Done it")],
    ["dropTask", () => store.dropTask(cli, one.id)],
    ["restoreTask", () => store.restoreTask(cli, done.id)],
    ["moveTask", () => store.moveTask(window, two.id, one.id)],
    ["handOff", () => store.handOff(cli, one.id, "writer")],
    ["handBack", () => store.handBack(ownSession, one.id, "Can't do it")],
    ["startSession", () => store.startSession(window, one.id, "claude")],
    ["setSessionPlace", () => store.setSessionPlace(window, ran.id, "pane-1")],
    ["endSession", () => store.endSession(window, ran.id)],
    ["makeDailyCopy", () => store.makeDailyCopy(copies)],
    ["approveTask (the window's door)", () => approveTask(store, window, waiting.id)],
    ["markLooked (the window's door)", () => markLooked(store, window, reviewed.id)],
    ["clearAllLooked (the window's door)", () => clearAllLooked(store, window)],
    ["markForReviewAgain (the window's door)", () => markForReviewAgain(store, window, [lookedOf(reviewed)])],
  ];
}

test("every call the store has is listed as a read or a change, so a new one can't slip past the seal's test", (t) => {
  const { store } = scratchStore(t);
  const calls = Object.getOwnPropertyNames(Object.getPrototypeOf(store)).filter((name) => name !== "constructor" && typeof (store as any)[name] === "function");
  assert.deepEqual([...calls].sort(), [...READS, ...WRITES].sort());
});

test("on a sealed file, every change is refused with the moved words, and nothing is written", (t) => {
  const f = laidOut(t);
  const copies = join(scratchFolder(t), "copies");
  seal(f.store.file);
  const before = dump(f.store.file);
  const listed = changes(f, copies);
  assert.deepEqual(
    WRITES.filter((name) => !listed.some(([what]) => what === name)),
    [],
    "every change the store has is tried",
  );
  for (const [what, call] of listed) assert.throws(call, isMoved, what);
  assert.equal(dump(f.store.file), before, "nothing was written");
  assert.equal(existsSync(copies), false, "no daily copy was made");
  // Reads still answer, from the list as it was.
  assert.equal(f.store.getTask(cli, f.one.id).title, "One");
  assert.ok(f.store.listTasks(cli).length > 0);
});

test("the same changes all work on the file before it is sealed, so the refusals above come from the seal", (t) => {
  const names = changes(laidOut(t), "").map(([what]) => what);
  for (const what of names) {
    // Each on a fresh layout: some undo what another needs (finishing One, then starting it).
    const call = changes(laidOut(t), join(scratchFolder(t), "copies")).find(([w]) => w === what)![1];
    assert.doesNotThrow(call, what);
  }
});

test("the moved words say what happened and what to do, with no code in them", () => {
  assert.equal(
    movedWords("/some/folder"),
    "Your tasks moved to a new folder when Brega was updated, and this program still uses the old one (/some/folder), so nothing was changed. Start this session or program again.",
  );
  assert.ok(!movedWords().includes("("), "without a folder, no brackets");
});

test("new code given a sealed file refuses it at open, writes nothing, and never takes the seal off", (t) => {
  const { store } = scratchStore(t);
  store.addTask(cli, { title: "Made before the move" });
  const file = store.file;
  store.close();
  seal(file);
  const before = dump(file);
  const folder = join(file, "..");
  assert.throws(
    () => openStore(file),
    (e: unknown) => e instanceof StoreError && e.code === "newer_file" && e.message === movedWords(folder),
  );
  assert.equal(dump(file), before);
  const db = new DatabaseSync(file);
  t.after(() => db.close());
  assert.equal((db.prepare("PRAGMA user_version").get() as { user_version: number }).user_version, SEALED + CURRENT_VERSION, "still sealed");
});

test("sealedFile reads only: a missing file is not sealed and isn't made", (t) => {
  const folder = scratchFolder(t);
  const missing = join(folder, "none", "tasks.db");
  assert.equal(sealedFile(missing), false);
  assert.equal(existsSync(join(folder, "none")), false);
  const { store } = scratchStore(t);
  assert.equal(sealedFile(store.file), false);
  seal(store.file);
  assert.equal(sealedFile(store.file), true);
  // A file that isn't a database isn't known to be sealed: whoever opens it next says what is wrong.
  const broken = join(folder, "broken.db");
  writeFileSync(broken, "not a database at all, just words that go on long enough to fill a header and more");
  assert.equal(sealedFile(broken), false);
});

test("doctor names a sealed tasks file for what it is", (t) => {
  const data = join(scratchFolder(t), "old");
  mkdirSync(data);
  const store: Store = openStore(databaseFile(data));
  store.close();
  seal(databaseFile(data));
  const part = checkTasks(null as never, childEnv(data));
  assert.equal(part.inOrder, false);
  assert.match(part.says, /^The file at .+\/old\/tasks\.db is from before your tasks moved to a new folder, sealed so nothing more is written there\. Point TASKS_DATA_DIR at the new folder, or leave it unset\.$/);
});
