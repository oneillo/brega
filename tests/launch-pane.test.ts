// The start file that carries a session's token from the launcher to the
// program in its pane, and that program's own refusals: a start file is
// used once and only if no one else could read it, and a session whose
// `claude` can't run is ended so its task comes back.
import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, readdirSync, statSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { startsFolder, sweepStartFiles, takeStartFile, writeStartFile, type StartFile } from "../src/launch/startfile.ts";
import { ROOT } from "./helpers/launch-standins.ts";
import { childEnv, scratchFolder } from "./helpers/scratch.ts";
import { scratchStore, window } from "./helpers/store-setup.ts";

const PANE = join(ROOT, "src", "launch", "pane.ts");

const aStart = (dataFolder: string, more: Partial<StartFile> = {}): StartFile => ({
  session: 1,
  token: "a-long-random-token",
  dataFolder,
  claude: "/no/such/claude",
  args: ["--name=A task"],
  ...more,
});

test("a start file only this user can read, in its own folder, is used once", (t) => {
  const folder = scratchFolder(t);
  const file = writeStartFile(aStart(folder));
  assert.equal(statSync(startsFolder(folder)).mode & 0o777, 0o700);
  assert.equal(statSync(file).mode & 0o777, 0o600);
  assert.deepEqual(takeStartFile(file), aStart(folder));
  assert.equal(existsSync(file), false, "taking it removes it");
  assert.throws(() => takeStartFile(file), { name: "Error", message: "The start file is gone: it was used already, or it was left too long." });
});

test("a start file others could read is removed and not used, and one outside a starts folder is refused", (t) => {
  const folder = scratchFolder(t);
  const file = writeStartFile(aStart(folder));
  chmodSync(file, 0o644);
  assert.throws(() => takeStartFile(file), /Others could read the start file, so it wasn't used\./);
  assert.equal(existsSync(file), false);
  const elsewhere = join(folder, "start.json");
  writeFileSync(elsewhere, JSON.stringify(aStart(folder)), { mode: 0o600 });
  assert.throws(() => takeStartFile(elsewhere), /This isn't a start file\./);
  assert.equal(existsSync(elsewhere), true, "a file that isn't one is left alone");
  const notAStart = join(startsFolder(folder), "x.json");
  writeFileSync(notAStart, JSON.stringify({ session: "S-1" }), { mode: 0o600 });
  assert.throws(() => takeStartFile(notAStart), /The start file doesn't hold a start\./);
  assert.equal(existsSync(notAStart), false);
});

test("a start file carries other session times only as whole milliseconds, and only the ones there are", (t) => {
  const folder = scratchFolder(t);
  assert.deepEqual(takeStartFile(writeStartFile(aStart(folder, { times: { graceMs: 1000 } }))).times, { graceMs: 1000 });
  for (const times of [{ graceMs: -1 }, { checkMs: 0.5 }, { limitMs: "7200000" }, { sleepMs: 5 }, [1000]]) {
    const file = writeStartFile(aStart(folder, { times: times as any }));
    assert.throws(() => takeStartFile(file), /The start file doesn't hold a start\./, JSON.stringify(times));
  }
});

test("start files left over (a start that never got its pane) are cleared after five minutes", (t) => {
  const folder = scratchFolder(t);
  const old = writeStartFile(aStart(folder));
  const fresh = writeStartFile(aStart(folder));
  const sixMinutesAgo = new Date(Date.now() - 6 * 60_000);
  utimesSync(old, sixMinutesAgo, sixMinutesAgo);
  sweepStartFiles(folder);
  assert.deepEqual(readdirSync(startsFolder(folder)), [fresh.split("/").at(-1)]);
  sweepStartFiles(join(folder, "nothing-here"));
});

test("the pane's program with no start file says so in one line and starts nothing", (t) => {
  const folder = scratchFolder(t);
  mkdirSync(startsFolder(folder));
  const ran = spawnSync(process.execPath, [PANE, join(startsFolder(folder), "used.json")], { env: childEnv(folder), encoding: "utf8", timeout: 15_000 });
  assert.equal(ran.status, 2);
  assert.equal(ran.stderr, "Nothing was started. The start file is gone: it was used already, or it was left too long.\n");
  assert.equal(ran.stdout, "");
});

test("when claude can't be run, the pane's program ends the session and the task comes back", (t) => {
  const { store, folder } = scratchStore(t, { now: () => new Date() });
  const task = store.addTask(window, { title: "Draft the blog intro" });
  const { session, token } = store.startSession(window, task.id, "writer");
  const file = writeStartFile(aStart(folder, { session: session.id, token, claude: join(folder, "no-claude-here") }));
  const ran = spawnSync(process.execPath, [PANE, file], { env: childEnv(folder), encoding: "utf8", timeout: 15_000 });
  assert.equal(ran.status, 2);
  assert.equal(ran.stderr, "Claude Code couldn't be started, so the task goes back.\n");
  assert.equal(existsSync(file), false);
  const ended = store.sessions(window, { taskId: task.id })[0]!;
  assert.deepEqual([ended.endedAt !== null, ended.endedUnfinished], [true, true]);
  assert.equal(store.trail(window, task.id).at(-1)!.by.sessionId, session.id, "ended by the session itself, with its own token");
  assert.equal(store.getTask(window, task.id).status, "open");
});
