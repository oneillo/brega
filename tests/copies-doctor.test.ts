// `tasks doctor`'s line on the daily copies: when the last one was made. It
// is not in order only when the copies can't be written, or none is there
// though the app has tried; a last copy days old is fine (Brega may have been
// closed). Through the real command, the line is in install-setup.test.ts.
import test, { type TestContext } from "node:test";
import assert from "node:assert/strict";
import { chmodSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { checkCopies } from "../src/cli/doctor.ts";
import { copiesFolder, today } from "../src/store/index.ts";
import { shortDay } from "../src/store/repeat.ts";
import { EM_DASH } from "./helpers/cli-run.ts";
import { childEnv, scratchFolder } from "./helpers/scratch.ts";

function dataIn(t: TestContext) {
  const data = join(scratchFolder(t), "data");
  return { data, copies: copiesFolder(data), env: childEnv(data) };
}

/** Run `fn` with write permission taken away from `folder`, then give it back so the folder can be removed. */
function whileReadOnly<T>(folder: string, fn: () => T): T {
  chmodSync(folder, 0o500);
  try {
    return fn();
  } finally {
    chmodSync(folder, 0o700);
  }
}

test("no copies yet, before the app has run: in order, and it says when they come", (t) => {
  const { env, copies } = dataIn(t);
  const part = checkCopies(null, env);
  assert.equal(part.inOrder, true);
  assert.equal(part.says, `None yet. Brega makes one each day it is open, in ${copies}, and keeps the last 14.`);
  assert.ok(!part.says.includes(EM_DASH));
});

test("copies there: in order, with the day of the last one, however old", (t) => {
  const { env, copies } = dataIn(t);
  mkdirSync(copies, { recursive: true });
  for (const name of ["tasks-2026-11-01.db", "tasks-2026-11-03.db", "tasks-2026-11-03.db.42.partial", "notes.txt"]) writeFileSync(join(copies, name), "");
  const part = checkCopies(null, env);
  assert.equal(part.inOrder, true, "days old is fine: Brega may have been closed");
  assert.equal(part.says, `The last one is from ${shortDay("2026-11-03", today(new Date()))}. 2 are kept in ${copies}.`);

  const one = dataIn(t);
  mkdirSync(one.copies, { recursive: true });
  writeFileSync(join(one.copies, "tasks-2026-11-12.db"), "");
  assert.match(checkCopies(null, one.env).says, /\. 1 is kept in /);
});

test("none there though the app has tried: not in order, with what to do", (t) => {
  const { env, copies } = dataIn(t);
  mkdirSync(copies, { recursive: true });
  writeFileSync(join(copies, "tasks-2026-11-12.db.42.partial"), "");
  const part = checkCopies(null, env);
  assert.equal(part.inOrder, false);
  assert.equal(part.says, `None in ${copies}, though Brega has tried to make one. Open Brega, then check again: if there is still none, the disk may be full.`);
});

test("copies that can't be written: not in order", (t) => {
  const { env, copies } = dataIn(t);
  mkdirSync(copies, { recursive: true });
  writeFileSync(join(copies, "tasks-2026-11-12.db"), "");
  let part = whileReadOnly(copies, () => checkCopies(null, env));
  assert.equal(part.inOrder, false);
  assert.equal(part.says, `Brega can't write in ${copies}, so it can't make new ones. Give your user permission to write there.`);

  // No copies' folder yet, and the data folder can't be written: none can be made.
  const other = dataIn(t);
  mkdirSync(other.data, { recursive: true });
  part = whileReadOnly(other.data, () => checkCopies(null, other.env));
  assert.equal(part.inOrder, false);
  assert.equal(part.says, `None, and Brega can't write in ${other.data} to make them. Give your user permission to write there.`);

  // A file where the folder should be.
  const third = dataIn(t);
  mkdirSync(third.data, { recursive: true });
  writeFileSync(third.copies, "in the way");
  assert.deepEqual(checkCopies(null, third.env), { inOrder: false, says: `${third.copies} is a file, so Brega can't put copies there. Move it away.` });
});
