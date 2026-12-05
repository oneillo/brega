// B23-20: promises about starting a session that had no test.
// - L12: one start at a time in one program, so two clicks at once make one
//   "Tasks" session in Rex, not two.
// - L13b: start files left by a start that never got its pane are swept, by
//   a Start and by the check of gone sessions (each holds its session's token).
// - P7: a session ended before its pane's program ran starts nothing.
// - P2, P2b: claude doesn't get Claude Code's mark (CLAUDECODE) or this
//   program's NODE_OPTIONS.
// - P11: a claude that doesn't stop when asked is killed 5 seconds later.
// With stand-ins for rex and claude, throwaway data folders and the repo's
// own pane program.
import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readdirSync, utimesSync } from "node:fs";
import { join } from "node:path";
import { endGoneSessions, startOnTask, type StartResult } from "../src/launch/index.ts";
import { startsFolder, writeStartFile } from "../src/launch/startfile.ts";
import type { Actor, SessionRecord } from "../src/store/index.ts";
import { ROOT, standIns, type ClaudeCall, type StandIns } from "./helpers/launch-standins.ts";
import { childEnv } from "./helpers/scratch.ts";
import { eventually } from "./helpers/window.ts";
import { scratchStore, window } from "./helpers/store-setup.ts";

const PANE = join(ROOT, "src", "launch", "pane.ts");
const handOffStarter: Actor = { kind: "app", why: "its hand-off was due" };

function started(result: StartResult): SessionRecord {
  assert.ok(result.ok, result.ok ? "" : result.message);
  return result.session;
}

const claude = (stand: StandIns): Promise<ClaudeCall> => eventually(() => stand.claudeCalls()[0], 10_000, "claude to start") as Promise<ClaudeCall>;
const running = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};
const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** A start file written six minutes ago, and one written now. */
function leftOver(folder: string): { old: string; fresh: string } {
  const start = { session: 1, token: "a-long-random-token", dataFolder: folder, claude: "/no/such/claude", args: ["--name=A task"] };
  const old = writeStartFile(start);
  const fresh = writeStartFile(start);
  const sixMinutesAgo = new Date(Date.now() - 6 * 60_000);
  utimesSync(old, sixMinutesAgo, sixMinutesAgo);
  return { old: old.split("/").at(-1)!, fresh: fresh.split("/").at(-1)! };
}

test("L12: two Starts at the same moment make one Tasks session in Rex, with a tab for each", async (t) => {
  const stand = standIns(t);
  const { store, folder } = scratchStore(t, { now: () => new Date() });
  const setup = stand.setup(folder);
  stand.claudeMode("wait");
  const first = store.addTask(window, { title: "Draft the blog intro" });
  const second = store.addTask(window, { title: "Plan the week's workouts" });
  const both = await Promise.all([startOnTask(store, setup, window, first.id, "writer"), startOnTask(store, setup, window, second.id, "trainer")]);
  for (const result of both) started(result);
  assert.deepEqual(stand.rexState().sessions.map((s) => s.label), ["Tasks"]);
  assert.equal(stand.rexState().panes.length, 2);
});

test("L13b: a Start sweeps a start file left over, even when Rex can't be reached", async (t) => {
  const stand = standIns(t);
  const { store, folder } = scratchStore(t, { now: () => new Date() });
  const { fresh } = leftOver(folder);
  stand.rexMode({ down: true });
  const task = store.addTask(window, { title: "Draft the blog intro" });
  const result = await startOnTask(store, stand.setup(folder), window, task.id, "writer");
  assert.equal(result.ok, false);
  assert.deepEqual(readdirSync(startsFolder(folder)), [fresh]);
});

test("L13b: the check of gone sessions sweeps a start file left over", async (t) => {
  const stand = standIns(t);
  const { store, folder } = scratchStore(t, { now: () => new Date() });
  const { fresh } = leftOver(folder);
  assert.deepEqual(await endGoneSessions(store, stand.setup(folder)), []);
  assert.deepEqual(readdirSync(startsFolder(folder)), [fresh]);
});

test("P7: a session ended before its pane's program ran starts nothing", (t) => {
  const stand = standIns(t);
  const { store, folder } = scratchStore(t, { now: () => new Date() });
  const task = store.addTask(window, { title: "Draft the blog intro" });
  const { session, token } = store.startSession(window, task.id, "writer");
  store.endSession({ kind: "app", why: "its tab in Rex never opened" }, session.id);
  const file = writeStartFile({ session: session.id, token, dataFolder: folder, claude: stand.claude, args: ["--name=Draft the blog intro"] });
  const ran = spawnSync(process.execPath, [PANE, file], { env: childEnv(folder), encoding: "utf8", timeout: 15_000 });
  assert.equal(ran.status, 2);
  assert.equal(ran.stderr, "Nothing was started. This session was ended before it could start.\n");
  assert.deepEqual(stand.claudeCalls(), [], "claude was never run");
});

test("P2, P2b: claude gets neither Claude Code's mark nor this program's NODE_OPTIONS", (t) => {
  const stand = standIns(t);
  const { store, folder } = scratchStore(t, { now: () => new Date() });
  const task = store.addTask(window, { title: "Draft the blog intro" });
  const { session, token } = store.startSession(window, task.id, "writer");
  const file = writeStartFile({ session: session.id, token, dataFolder: folder, claude: stand.claude, args: ["--name=Draft the blog intro"] });
  const env = childEnv(folder, { CLAUDECODE: "1", NODE_OPTIONS: "--no-warnings" });
  const ran = spawnSync(process.execPath, [PANE, file], { env, encoding: "utf8", timeout: 15_000 });
  assert.equal(ran.status, 0, ran.stderr);
  const [call] = stand.claudeCalls();
  assert.ok(call, "claude was run");
  assert.equal(call.env.CLAUDECODE, undefined, "no CLAUDECODE");
  assert.equal(call.env.NODE_OPTIONS, undefined, "no NODE_OPTIONS");
});

test("P11: a claude that doesn't stop when asked is killed about 5 seconds later", async (t) => {
  const stand = standIns(t);
  const { store, folder } = scratchStore(t, { now: () => new Date() });
  // The only way the pane's program asks claude to stop without being stopped itself: a hand-off past its time limit (short here).
  const setup = stand.setup(folder, { sessionTimes: { checkMs: 100, graceMs: 60_000, limitMs: 300 } });
  stand.claudeMode("wait past a stop");
  const task = store.addTask(window, { title: "Draft the newsletter" });
  store.handOff(window, task.id, "writer");
  started(await startOnTask(store, setup, handOffStarter, task.id, "writer", { handoff: true }));
  const call = await claude(stand);
  await eventually(() => stand.claudeSignals().some((s) => s.pid === call.pid && s.signal === "SIGTERM"), 10_000, "claude to be asked to stop");
  const asked = Date.now();
  await pause(1_500);
  assert.ok(running(call.pid), "it is given time to stop by itself");
  await eventually(() => !running(call.pid), 10_000, "claude to be killed");
  assert.ok(Date.now() - asked >= 4_000, "not before the wait is up");
});
