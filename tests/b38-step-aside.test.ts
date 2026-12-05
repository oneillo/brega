// Batch 38, item 1, "never twice": a run of `tasks start-handoffs` by Brega's
// own scheduler (its launch agent sets TASKS_OWN_SCHEDULER, fixed text in its
// file) steps aside while the heartbeat's job starts hand-offs: it exits 1 at
// once, starts nothing and doesn't even open the tasks file. Otherwise it
// runs as any other, and notes its run as Brega's own, so the Settings row
// doesn't take it for something else. Made-up home folders; no real Rex,
// Claude Code or launchctl.
import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { HANDOFFS_RAN } from "../src/launch/scheduler.ts";
import { OWN_LABEL, OWN_RUN_ENV, otherRanLately } from "../src/launch/own-scheduler.ts";
import { storeIn, tasks } from "./helpers/cli-run.ts";
import { scratchFolder } from "./helpers/scratch.ts";
import { window as you } from "./helpers/store-setup.ts";
import { heartbeatHome, heartbeatTimer } from "./stranger-macs.ts";

const minutesFromNow = (minutes: number) => new Date(Date.now() + minutes * 60_000);

/** A made-up home, with the heartbeat and its hand-offs job if asked. */
function home(t: Parameters<typeof scratchFolder>[0], heartbeat: boolean): string {
  const folder = join(scratchFolder(t), "home");
  if (heartbeat) {
    heartbeatHome(join(folder, ".heartbeat"), true);
    heartbeatTimer(folder, "com.someone.heartbeat", join(folder, ".heartbeat"));
  }
  return folder;
}

test("Brega's own run, with the heartbeat's job on: exits 1 at once, says why, starts nothing, and leaves the data folder as it was", (t) => {
  const dir = scratchFolder(t);
  const store = storeIn(t, dir);
  const due = store.addTask(you, { title: "Draft the newsletter" });
  store.handOff(you, due.id, "writer", minutesFromNow(-1));
  const before = readdirSync(dir).sort();

  const ran = tasks(dir, ["start-handoffs"], { HOME: home(t, true), [OWN_RUN_ENV]: "1" });
  assert.equal(ran.code, 1, ran.err);
  assert.equal(ran.out, "The heartbeat's job starts hand-offs on this Mac, so this run of Brega's own scheduler stepped aside. Nothing was started.\n");
  assert.equal(ran.err, "");
  assert.deepEqual(readdirSync(dir).sort(), before, "no note of a run, no daily copy");
  assert.deepEqual(store.sessions(you), []);
  assert.equal(store.getTask(you, due.id).handoffAt !== null, true, "still due, for the heartbeat's job");

  const json = tasks(dir, ["start-handoffs", "--json"], { HOME: home(t, true), [OWN_RUN_ENV]: "1" });
  assert.equal(json.code, 1);
  assert.match(JSON.parse(json.out).steppedAside, /stepped aside/);

  // Into a folder with no tasks yet: not even the file is made.
  const empty = scratchFolder(t);
  assert.equal(tasks(empty, ["start-handoffs"], { HOME: home(t, true), [OWN_RUN_ENV]: "1" }).code, 1);
  assert.deepEqual(readdirSync(empty), []);
});

test("the heartbeat's own run, with the same job on, goes on as usual", (t) => {
  const dir = scratchFolder(t);
  storeIn(t, dir);
  const ran = tasks(dir, ["start-handoffs"], { HOME: home(t, true) });
  assert.deepEqual([ran.code, ran.out], [1, "No hand-offs are due.\n"]);
  assert.ok(existsSync(join(dir, HANDOFFS_RAN)));
  assert.equal(otherRanLately(dir), true, "the window counts it as something else");
});

test("Brega's own run with no heartbeat goes on, and notes its run as Brega's own", (t) => {
  const dir = scratchFolder(t);
  storeIn(t, dir);
  const ran = tasks(dir, ["start-handoffs"], { HOME: home(t, false), [OWN_RUN_ENV]: "1" });
  assert.deepEqual([ran.code, ran.out], [1, "No hand-offs are due.\n"]);
  assert.match(readFileSync(join(dir, HANDOFFS_RAN), "utf8"), new RegExp(`^\\d{4}-\\d{2}-\\d{2}T[\\d:.]+Z ${OWN_LABEL.replace(/\./g, "\\.")}\\n$`));
  assert.equal(otherRanLately(dir), false, "not something else");
});
