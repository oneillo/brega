// tasks handoffs-due: the free check the heartbeat calls. It exits 0 when a
// hand-off is due and 1 when none is. Anything that goes wrong exits 2, so a
// broken database can never pass for "nothing due".
import test from "node:test";
import assert from "node:assert/strict";
import { cpSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { dirname, join } from "node:path";
import type { Actor, Task } from "../src/store/types.ts";
import { childEnv, scratchFolder } from "./helpers/scratch.ts";
import { BIN, assertFailsPlainly, storeIn, tasks } from "./helpers/cli-run.ts";
import { setHandoffTimeBehindTheStore } from "./helpers/cli-database.ts";
import { window as you } from "./helpers/store-setup.ts";

const minutesFromNow = (minutes: number) => new Date(Date.now() + minutes * 60_000);

test("none due: exits 1, in plain words and in JSON", (t) => {
  const dir = scratchFolder(t);
  const store = storeIn(t, dir);
  // A task for an agent is not a hand-off until it is handed off.
  const task = store.addTask(you, { title: "Draft the newsletter" });
  store.updateTask(you, task.id, { who: "writer" });

  const plain = tasks(dir, ["handoffs-due"]);
  assert.equal(plain.code, 1, plain.err);
  assert.equal(plain.out, "No hand-offs are due.\n");
  assert.equal(plain.err, "");

  const json = tasks(dir, ["handoffs-due", "--json"]);
  assert.equal(json.code, 1, json.err);
  assert.deepEqual(JSON.parse(json.out), []);
  assert.equal(json.err, "");
});

test("none due on a brand new data folder: exits 1", (t) => {
  const dir = scratchFolder(t);
  const ran = tasks(dir, ["handoffs-due"]);
  assert.equal(ran.code, 1, ran.err);
  assert.equal(ran.out, "No hand-offs are due.\n");
});

test("one due, one for later, one waiting for your OK: only the due one is listed, and it exits 0", (t) => {
  const dir = scratchFolder(t);
  const store = storeIn(t, dir);

  const due = store.addTask(you, { title: "Draft the newsletter" });
  store.handOff(you, due.id, "writer", minutesFromNow(-1));
  const later = store.addTask(you, { title: "Plan next week" });
  store.handOff(you, later.id, "claude", minutesFromNow(60));

  // A task made by a session that ran with nobody watching waits for your OK.
  const inbox = store.addTask(you, { title: "Read the inbox" });
  const { session } = store.startSession({ kind: "app", why: "a hand-off" }, inbox.id, "claude");
  assert.equal(session.attended, false);
  const unwatched: Actor = { kind: "started session", via: "connector", session };
  const waiting = store.addTask(unwatched, { title: "Wire the money", who: "financial-advisor" });
  assert.equal(waiting.waitingForOk, true);
  // Nobody can hand it off...
  for (const actor of [you, unwatched]) {
    assert.throws(() => store.handOff(actor, waiting.id, "financial-advisor", minutesFromNow(-1)), /waiting for your OK/);
  }
  // ...and even with a start time put on it behind the store's back, it is never listed.
  setHandoffTimeBehindTheStore(store.file, waiting.id, minutesFromNow(-5));

  const plain = tasks(dir, ["handoffs-due"]);
  assert.equal(plain.code, 0, plain.err);
  assert.equal(plain.out, `${due.ref}  writer  Draft the newsletter\n`);
  assert.equal(plain.err, "");

  const json = tasks(dir, ["handoffs-due", "--json"]);
  assert.equal(json.code, 0, json.err);
  const listed = JSON.parse(json.out) as (Task & { agent: string })[];
  assert.equal(listed.length, 1);
  const [one] = listed;
  assert.equal(one!.id, due.id);
  assert.equal(one!.ref, due.ref);
  assert.equal(one!.agent, "writer");
  assert.equal(one!.title, "Draft the newsletter");
  assert.ok(one!.handoffAt && Date.parse(one!.handoffAt) <= Date.now(), "its start time has come");
});

test("several due: one line each, oldest start time first", (t) => {
  const dir = scratchFolder(t);
  const store = storeIn(t, dir);
  const first = store.addTask(you, { title: "Draft the newsletter" });
  const second = store.addTask(you, { title: "Check the budget" });
  store.handOff(you, second.id, "financial-advisor", minutesFromNow(-30));
  store.handOff(you, first.id, "writer", minutesFromNow(-10));

  const ran = tasks(dir, ["handoffs-due"]);
  assert.equal(ran.code, 0, ran.err);
  assert.equal(ran.out, [
    `${second.ref}  financial-advisor  Check the budget`,
    `${first.ref}  writer             Draft the newsletter`,
    "",
  ].join("\n"));
});

test("a data folder that can't be opened exits 2, never 1", (t) => {
  const scratch = scratchFolder(t);

  // A file where the data folder should be.
  const notAFolder = join(scratch, "not-a-folder");
  writeFileSync(notAFolder, "");
  // A database file that isn't a database.
  const junk = join(scratch, "junk");
  mkdirSync(junk);
  writeFileSync(join(junk, "tasks.db"), "this is not a database, just some words that are long enough to look like a header".repeat(50));
  // A folder where the database file should be.
  const folderInTheWay = join(scratch, "folder-in-the-way");
  mkdirSync(join(folderInTheWay, "tasks.db"), { recursive: true });

  for (const dir of [notAFolder, junk, folderInTheWay]) {
    assertFailsPlainly(tasks(dir, ["handoffs-due"]), /^Couldn't open your tasks/);
    assertFailsPlainly(tasks(dir, ["handoffs-due", "--json"]), /^Couldn't open your tasks/);
  }
});

test("a session token that matches no session exits 2, never 1", (t) => {
  const dir = scratchFolder(t);
  assertFailsPlainly(tasks(dir, ["handoffs-due"], { TASKS_SESSION_TOKEN: "made-up" }), /doesn't match any session/);
});

test("even a broken copy of the command, with code that fails to load, exits 2, never 1", (t) => {
  const scratch = scratchFolder(t);
  const repo = dirname(dirname(BIN));
  const copy = join(scratch, "copy");
  for (const part of ["bin", "src", "package.json"]) cpSync(join(repo, part), join(copy, part), { recursive: true });
  rmSync(join(copy, "src", "cli", "words.ts"));
  const ran = spawnSync(join(copy, "bin", "tasks"), ["handoffs-due"], { env: childEnv(join(scratch, "data")), encoding: "utf8" });
  assert.equal(ran.status, 2, ran.stderr);
  assert.equal(ran.stdout, "");
  assert.match(ran.stderr, /^Something went wrong: [^\n]+\n$/);
});

test("a copy of the command with its starting file missing exits 2 with one plain line, never 1", (t) => {
  const scratch = scratchFolder(t);
  const repo = dirname(dirname(BIN));
  const copy = join(scratch, "copy");
  for (const part of ["bin", "src", "package.json"]) cpSync(join(repo, part), join(copy, part), { recursive: true });
  rmSync(join(copy, "src", "cli", "main.ts"));
  const ran = spawnSync(join(copy, "bin", "tasks"), ["handoffs-due"], { env: childEnv(join(scratch, "data")), encoding: "utf8" });
  assertFailsPlainly({ code: ran.status, out: ran.stdout, err: ran.stderr }, /^This command's own files are missing or can't be read/);
});
