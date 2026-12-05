// Batch 27, Part B: doctor's line on the daily copies tells the truth in four
// cases it got wrong, and its line on your tasks file never calls a file the
// copies' folder. Every other line is as it was (copies-doctor.test.ts).
//   1. R-3: an old file just brought up to date, with no daily copy yet, is in order.
//      Only then: an empty folder is what a failed first daily copy leaves (R-1).
//   2. R-4: when `copies` is a file, the tasks line doesn't call it the copies' folder.
//   3. A copy named for a far-off day (a clock that was wrong) is never "the last one".
//   4. The copy before an update is named, as in order.
// Everything is made in a throwaway data folder: never your tasks.
import test, { type TestContext } from "node:test";
import assert from "node:assert/strict";
import { chmodSync, mkdirSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { checkCopies, checkTasks } from "../src/cli/doctor.ts";
import { tilde } from "../src/install/places.ts";
import { BEFORE_UPDATE_COPY, upgrade, writeCopy } from "../src/store/db.ts";
import { copiesFolder, databaseFile, openStore, today } from "../src/store/index.ts";
import { shortDay } from "../src/store/repeat.ts";
import { EM_DASH } from "./helpers/cli-run.ts";
import { childEnv, scratchFolder } from "./helpers/scratch.ts";

function dataIn(t: TestContext) {
  const data = join(scratchFolder(t), "data");
  mkdirSync(data, { recursive: true });
  return { data, file: databaseFile(data), copies: copiesFolder(data), env: childEnv(data) };
}

/** A tasks file at an old layout, as one made by an older Brega. */
function writeOld(file: string, layout = 7): void {
  const old = new DatabaseSync(file);
  upgrade(old, file, layout);
  old.close();
}

/** A tasks file at the current layout. */
function writeCurrent(file: string): void {
  openStore(file).close();
}

/** A day `n` days from today, as a copy's name has it. */
function dayFromToday(n: number): string {
  const d = new Date();
  d.setDate(d.getDate() + n);
  return today(d);
}

const noneYet = (copies: string) => `None yet. Brega makes one each day it is open, in ${copies}, and keeps the last 14.`;
const tried = (copies: string) =>
  `None in ${copies}, though Brega has tried to make one. Open Brega, then check again: if there is still none, the disk may be full.`;
const beforeUpdate = " Your tasks as they were before the last update that changed their file are there too, in tasks-before-update.db.";

// 1. R-3

test("R-3: an old file opened for the first time, with no copies folder before: the copy before the update is there, no daily one yet, and it is in order", (t) => {
  const { file, copies, env } = dataIn(t);
  writeOld(file);
  // Doctor's own look at the file brings it up to date, as the app does, and makes the copies folder for the copy before the update.
  assert.equal(checkTasks(null as never, env).inOrder, true);
  const part = checkCopies(null, env);
  assert.equal(part.inOrder, true, part.says);
  assert.equal(part.says, noneYet(copies) + beforeUpdate);
  assert.ok(!part.says.includes(EM_DASH));
});

test("R-1: an empty copies folder beside a file that is up to date is not in order: it is what a failed first daily copy leaves", (t) => {
  const { file, copies, env } = dataIn(t);
  writeCurrent(file);
  mkdirSync(copies);
  assert.deepEqual(checkCopies(null, env), { inOrder: false, says: tried(copies) });
});

test("R-1: the first daily copy failing beside a file that is up to date: doctor still says Brega tried, and the disk may be full", (t) => {
  const { file, copies, env } = dataIn(t);
  writeCurrent(file);
  // A copy that fails (here, of a file already closed) makes the folder, then removes its half-made copy.
  const closed = new DatabaseSync(file);
  closed.close();
  assert.throws(() => writeCopy(closed, join(copies, `tasks-${today(new Date())}.db`)));
  assert.deepEqual(readdirSync(copies), [], "the failed copy leaves the folder empty");
  const part = checkCopies(null, env);
  assert.deepEqual(part, { inOrder: false, says: tried(copies) });
});

test("R-3: only the copy before an update there, beside a file that is up to date: in order", (t) => {
  const { file, copies, env } = dataIn(t);
  writeCurrent(file);
  mkdirSync(copies);
  writeFileSync(join(copies, BEFORE_UPDATE_COPY), "");
  assert.deepEqual(checkCopies(null, env), { inOrder: true, says: noneYet(copies) + beforeUpdate });
});

test("R-3: still not in order when a copy was started and never finished, or the file isn't up to date, or there is no file", (t) => {
  // A half-made daily copy: Brega tried and didn't finish.
  const half = dataIn(t);
  writeCurrent(half.file);
  mkdirSync(half.copies);
  writeFileSync(join(half.copies, `tasks-${today(new Date())}.db.42.partial`), "");
  assert.deepEqual(checkCopies(null, half.env), { inOrder: false, says: tried(half.copies) });

  // The file is still at an old layout (no one has opened it since the folder was made).
  const old = dataIn(t);
  writeOld(old.file);
  mkdirSync(old.copies);
  assert.deepEqual(checkCopies(null, old.env), { inOrder: false, says: tried(old.copies) });

  // No tasks file at all beside an empty copies folder.
  const none = dataIn(t);
  mkdirSync(none.copies);
  assert.deepEqual(checkCopies(null, none.env), { inOrder: false, says: tried(none.copies) });
});

test("R-3: an empty copies folder nobody can write in keeps its own words, not in order", (t) => {
  const { file, copies, env } = dataIn(t);
  writeCurrent(file);
  mkdirSync(copies);
  chmodSync(copies, 0o500);
  try {
    assert.deepEqual(checkCopies(null, env), {
      inOrder: false,
      says: `Brega can't write in ${copies}, so it can't make new ones. Give your user permission to write there.`,
    });
  } finally {
    chmodSync(copies, 0o700);
  }
});

// 2. R-4

test("R-4: an old file that can't be brought up to date because copies is a file: the tasks line doesn't call it the copies' folder", (t) => {
  const { file, copies, env } = dataIn(t);
  writeOld(file);
  writeFileSync(copies, "in the way");
  const part = checkTasks(null as never, env);
  assert.equal(part.inOrder, false);
  assert.equal(
    part.says,
    `The file at ${tilde(file)} can't be opened: Brega keeps a copy of your tasks before an update changes their file, and it couldn't make one, so your tasks were left as they were. ${copies} is a file, so the copy can't go there. Move that file away, then try again.`,
  );
  assert.ok(!part.says.includes("daily copies are in"));
});

test("R-4: a file that can't be opened beside a real copies folder still says where the daily copies are", (t) => {
  const { file, copies, env } = dataIn(t);
  writeFileSync(file, "not a tasks file, just words long enough to be read as something");
  mkdirSync(copies);
  const part = checkTasks(null as never, env);
  assert.equal(part.inOrder, false);
  assert.ok(part.says.endsWith(` Its daily copies are in ${tilde(copies)}.`), part.says);
});

// 3. The far-off name

test("a copy named for a far-off day is never the last one, and isn't counted among those kept", (t) => {
  const { file, copies, env } = dataIn(t);
  writeCurrent(file);
  mkdirSync(copies);
  const past = dayFromToday(-3);
  for (const day of [dayFromToday(-5), past, dayFromToday(400), "2099-01-01"]) writeFileSync(join(copies, `tasks-${day}.db`), "");
  const part = checkCopies(null, env);
  assert.equal(part.inOrder, true);
  assert.equal(part.says, `The last one is from ${shortDay(past, today(new Date()))}. 2 are kept in ${copies}.`);
});

test("a copy named today is the last one, beside one named tomorrow", (t) => {
  const { file, copies, env } = dataIn(t);
  writeCurrent(file);
  mkdirSync(copies);
  const now = today(new Date());
  for (const day of [now, dayFromToday(1)]) writeFileSync(join(copies, `tasks-${day}.db`), "");
  assert.deepEqual(checkCopies(null, env), { inOrder: true, says: `The last one is from ${shortDay(now, now)}. 1 is kept in ${copies}.` });
});

test("when every copy is named for a day ahead, it reads as none: as an empty folder, or as one with only the copy before an update", (t) => {
  const { file, copies, env } = dataIn(t);
  writeCurrent(file);
  mkdirSync(copies);
  for (const day of [dayFromToday(30), "2099-01-01"]) writeFileSync(join(copies, `tasks-${day}.db`), "");
  assert.deepEqual(checkCopies(null, env), { inOrder: false, says: tried(copies) });
  writeFileSync(join(copies, BEFORE_UPDATE_COPY), "");
  assert.deepEqual(checkCopies(null, env), { inOrder: true, says: noneYet(copies) + beforeUpdate });
});

// 4. The copy before an update

test("the copy before an update is named, in order, beside daily copies; without it the line is as before", (t) => {
  const { file, copies, env } = dataIn(t);
  writeCurrent(file);
  mkdirSync(copies);
  const last = dayFromToday(-1);
  for (const day of [dayFromToday(-2), last]) writeFileSync(join(copies, `tasks-${day}.db`), "");
  const before = `The last one is from ${shortDay(last, today(new Date()))}. 2 are kept in ${copies}.`;
  assert.deepEqual(checkCopies(null, env), { inOrder: true, says: before });
  writeFileSync(join(copies, BEFORE_UPDATE_COPY), "");
  assert.deepEqual(checkCopies(null, env), { inOrder: true, says: before + beforeUpdate });
  assert.ok(!beforeUpdate.includes(EM_DASH));
});

test("a folder named like the copy before an update isn't named as one", (t) => {
  const { file, copies, env } = dataIn(t);
  writeCurrent(file);
  mkdirSync(join(copies, BEFORE_UPDATE_COPY), { recursive: true });
  const part = checkCopies(null, env);
  assert.ok(!part.says.includes(BEFORE_UPDATE_COPY), part.says);
});
