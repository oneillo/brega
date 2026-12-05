// tasks start-handoffs holds while the plan's usage is high (roadmap Batch
// 32, item 1): at 70% or more of the week, or 85% or more of the 5-hour
// window, due hand-offs wait, with no try used and the task as it was. Usage
// is read from Claude Code's /usage report, once per run and only when one
// is due. High usage exits 1, which the heartbeat keeps quiet; a reading
// that fails holds too but exits 2 with the reason first, so the heartbeat
// logs it and pauses the job after three in a row (review B32-R1). Ending
// sessions whose pane is gone and the day's copy run whatever the meters
// say. The claude here is
// the stand-in (helpers/launch-standins.ts), whose /usage answer has the
// shape Claude Code's own report printed on 2026-11-30.
import test, { type TestContext } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { copiesFolder, StoreError, type SessionRecord, type Store } from "../src/store/index.ts";
import { HANDOFF_STARTER, LAUNCHER, USAGE_HOLD, holdFor, startDueHandoffs, type Launcher } from "../src/launch/handoffs.ts";
import { parseUsage, readUsage, USAGE_SECONDS } from "../src/launch/usage.ts";
import type { LaunchSetup } from "../src/launch/index.ts";
import { startHandoffs } from "../src/cli/handoffs.ts";
import { HELP_BODY } from "../src/renderer/help/page.ts";
import { snapshot } from "./helpers/connector-client.ts";
import { standIns, type StandIns, type UsageMode } from "./helpers/launch-standins.ts";
import { scratchFolder } from "./helpers/scratch.ts";
import { storeIn, tasks } from "./helpers/cli-run.ts";
import { eventually } from "./helpers/window.ts";
import { MINUTE, app, scratchStore, window } from "./helpers/store-setup.ts";

const minutes = (store: Store, n: number) => new Date(Date.parse(store.now()) + n * MINUTE);
const copiesIn = (folder: string) => (existsSync(copiesFolder(folder)) ? readdirSync(copiesFolder(folder)) : []);

/** What the command prints, and its exit code, run in this process on this store. */
async function command(store: Store, launcher: Launcher, setup: () => LaunchSetup) {
  const out: string[] = [];
  const err: string[] = [];
  const code = await startHandoffs(store, {}, { out: (t) => void out.push(t), err: (t) => void err.push(t) }, false, { launcher, setup });
  return { code, out: out.join("\n"), err: err.join("\n") };
}

/** Two hand-offs due, as the tasks command sees them, run the way the heartbeat runs it. */
function twoDue(t: TestContext) {
  const stand = standIns(t);
  const dir = scratchFolder(t);
  const env = { ...stand.handoffEnv(dir), PATH: "/usr/bin:/bin" };
  const store = storeIn(t, dir);
  const one = store.addTask(window, { title: "Draft the newsletter" });
  const two = store.addTask(window, { title: "Check the budget" });
  store.handOff(window, one.id, "writer", new Date(Date.now() - 2 * MINUTE));
  store.handOff(window, two.id, "trainer", new Date(Date.now() - MINUTE));
  return { stand, dir, env, store, one, two };
}

/** Nothing was started: no tab asked of Rex, no agent run. */
function nothingStarted(stand: StandIns, store: Store) {
  assert.equal(stand.rexCalls().filter((c) => c.args[0] === "new" || c.args[0] === "window").length, 0, "no tab opened in Rex");
  assert.deepEqual(stand.claudeCalls(), [], "no agent was started");
  assert.deepEqual(store.sessions(window), [], "no session");
}

test("the two lines sit in one place, with the defaults the roadmap gives", () => {
  assert.deepEqual(USAGE_HOLD, { week: 70, fiveHours: 85 });
  assert.equal(USAGE_SECONDS, 20);
});

test("Help and the README say what the code does, with its numbers", () => {
  const read = (...path: string[]) => readFileSync(join(import.meta.dirname, "..", ...path), "utf8");
  const { week, fiveHours } = USAGE_HOLD;
  assert.match(HELP_BODY, /at most 10 a day, none while usage is high or can't be read/);
  const readme = read("README.md");
  assert.ok(readme.includes(`(${week}% of the week or ${fiveHours}% of the 5-hour window, from Claude Code's \`/usage\`), they wait, with no try used, and the run exits 1 as when there is nothing to start.`));
  assert.ok(readme.includes("If usage can't be read, they wait too, but the run exits 2 and says why"));
  assert.ok(readme.includes("1 when it had none to start or usage is high, and 2 when something went wrong, usage that couldn't be read included"));
  assert.ok(readme.includes("edit `USAGE_HOLD` in `src/launch/handoffs.ts`"));
  assert.ok(!readme.includes("\u2014"), "no em dashes");
});

test("below both lines, due hand-offs start, and usage is read once for several due and never when none is", async (t) => {
  const { stand, dir, env, one, two } = twoDue(t);
  stand.usageMode({ week: 69, fiveHours: 84 });
  stand.claudeMode("wait");
  const ran = tasks(dir, ["start-handoffs"], env);
  assert.equal(ran.code, 0, ran.err);
  assert.equal(ran.out, `Started Writer on ${one.ref} in Rex: Draft the newsletter\nStarted Trainer on ${two.ref} in Rex: Check the budget\n`);
  assert.equal(stand.usageCalls().length, 1, "once, though two were due");

  // As the heartbeat asks it: a local report in an empty folder of its own, with a clean environment.
  const call = stand.usageCalls()[0]!;
  assert.deepEqual(call.args, ["-p", "--restricted", "--strict-mcp-config", "--no-session-persistence", "--output-format", "stream-json", "--verbose", "/usage"]);
  assert.equal(call.env.PATH, `${stand.folder}:/usr/bin:/bin:/usr/sbin:/sbin`, "claude's own folder first, then the system's");
  assert.equal(call.env.HOME, stand.folder, "the home folder the command was given");
  for (const name of ["TASKS_DATA_DIR", "TASKS_SESSION_TOKEN", "TASKS_CLAUDE", "ELECTRON_RUN_AS_NODE", "CLAUDECODE"]) assert.equal(call.env[name], undefined, name);
  assert.match(call.cwd, /tasks-usage-/);
  assert.equal(existsSync(call.cwd), false, "its folder is gone");

  // Nothing due now: usage isn't read at all.
  const again = tasks(dir, ["start-handoffs"], env);
  assert.deepEqual([again.code, again.out], [1, "No hand-offs are due.\n"], again.err);
  assert.equal(stand.usageCalls().length, 1);
});

for (const [label, mode, line] of [
  ["at 70% of the week", { week: 70, fiveHours: 0 }, "Your plan's week is at 70% (the limit for hand-offs is 70%)"],
  ["at 85% of the 5-hour window", { week: 0, fiveHours: 85 }, "Your plan's 5-hour window is at 85% (the limit for hand-offs is 85%)"],
  ["over both", { week: 91.25, fiveHours: 100 }, "Your plan's week is at 91.3% and its 5-hour window at 100% (the limits for hand-offs are 70% and 85%)"],
] as const) {
  test(`${label}, due hand-offs wait: exit 1, one line naming the meter and its figure, no try used, nothing changed`, async (t) => {
    const { stand, dir, env, store, one, two } = twoDue(t);
    stand.usageMode(mode);
    const before = snapshot(store);
    const ran = tasks(dir, ["start-handoffs"], env);
    assert.deepEqual([ran.code, ran.out, ran.err], [1, `${line}, so 2 hand-offs wait. Nothing was changed.\n`, ""]);
    assert.equal(snapshot(store), before, "both still due, with no try counted and nothing on their trails");
    for (const task of [one, two]) assert.equal(store.getTask(window, task.id).handoffTries, 0);
    nothingStarted(stand, store);
    assert.equal(stand.usageCalls().length, 1);

    // In JSON too, for whatever reads it.
    const json = JSON.parse(tasks(dir, ["start-handoffs", "--json"], env).out);
    assert.deepEqual([json.waitForUsage, json.usageHold, json.started, json.failed], [[one.ref, two.ref], line, [], []]);

    // One due: it names it.
    store.dropTask(window, two.id);
    const single = tasks(dir, ["start-handoffs"], env);
    assert.deepEqual([single.code, single.out], [1, `${line}, so ${one.ref} waits. Nothing was changed.\n`]);

    // Below the line again: it starts.
    stand.usageMode({ week: 10, fiveHours: 10 });
    stand.claudeMode("wait");
    const later = tasks(dir, ["start-handoffs"], env);
    assert.deepEqual([later.code, later.out], [0, `Started Writer on ${one.ref} in Rex: Draft the newsletter\n`], later.err);
  });
}

for (const [label, mode, why] of [
  ["a report of words that aren't JSON", "garbage", "Claude Code's /usage report gave no usage. Is it signed in with your plan?"],
  ["a report that fails", "fails", "Claude Code's /usage report ended with code 1."],
  ["a report with no limits", "no limits", "Claude Code's /usage report gave no figure for the week or the 5-hour window."],
] as [string, UsageMode, string][]) {
  test(`${label} holds, and at every run is a failed check (exit 2) whose first line says it couldn't read usage`, async (t) => {
    const { stand, dir, env, store, one, two } = twoDue(t);
    stand.usageMode(mode);
    const before = snapshot(store);
    const line = `Couldn't read your plan's usage, so 2 hand-offs wait. ${why} Nothing was changed.`;
    // Three runs in a row, as the heartbeat would make them before it pauses the job: each one a 2, each with the reason first.
    for (let run = 0; run < 3; run++) {
      const ran = tasks(dir, ["start-handoffs"], env);
      assert.deepEqual([ran.code, ran.out, ran.err], [2, "", `${line}\n`], `run ${run + 1}`);
    }
    assert.ok(!/\([^)]*\(/.test(line), "no brackets inside brackets");
    assert.equal(snapshot(store), before, "no try used, nothing on a trail");
    nothingStarted(stand, store);

    // In JSON too, with the same exit code.
    const json = tasks(dir, ["start-handoffs", "--json"], env);
    assert.equal(json.code, 2, json.err);
    const said = JSON.parse(json.out);
    assert.deepEqual([said.waitForUsage, said.usageHold], [[one.ref, two.ref], `Couldn't read your plan's usage: ${why}`]);
  });
}

test("a report that doesn't answer in time is stopped, its folder removed, and the hand-offs wait", async (t) => {
  const stand = standIns(t);
  const { store, folder } = scratchStore(t, { now: () => new Date() });
  const task = store.addTask(window, { title: "Draft the newsletter" });
  store.handOff(window, task.id, "writer", minutes(store, -1));
  stand.usageMode("no answer");
  const before = snapshot(store);
  const quick: Launcher = { ...LAUNCHER, usage: (setup) => readUsage(setup.claude, { seconds: 1 }) };
  const ran = await command(store, quick, () => stand.setup(folder));
  assert.deepEqual([ran.code, ran.out, ran.err], [2, "", `Couldn't read your plan's usage, so ${task.ref} waits. Claude Code's /usage report didn't answer within 1 second. Nothing was changed.`]);
  assert.equal(snapshot(store), before);
  nothingStarted(stand, store);
  const call = stand.usageCalls()[0]!;
  assert.equal(existsSync(call.cwd), false, "its folder is gone");
  await eventually(() => !alive(call.pid), 5_000, "the report's program stopped");
});

test("during a hold, sessions whose pane is gone are still ended and the day's copy is still made", async (t) => {
  const stand = standIns(t);
  const { store, folder } = scratchStore(t);
  const lost = store.addTask(window, { title: "Sort the receipts" });
  store.handOff(window, lost.id, "writer", minutes(store, -60));
  const gone = store.startSession(app("hand-off"), lost.id, "writer", { handoff: true }).session;
  const waiting = store.addTask(window, { title: "Check the budget" });
  store.handOff(window, waiting.id, "trainer", minutes(store, -1));
  const order: string[] = [];
  const launcher: Launcher = {
    async start() {
      throw new Error("nothing starts during a hold");
    },
    async endGone(): Promise<SessionRecord[]> {
      order.push("end gone");
      return [store.endSession({ kind: "app", why: "its Rex pane is gone" }, gone.id)];
    },
    async usage() {
      order.push("usage");
      return { week: 99, fiveHours: 0 };
    },
  };
  assert.deepEqual(copiesIn(folder), []);
  const ran = await command(store, launcher, () => stand.setup(folder));
  assert.deepEqual(order, ["end gone", "usage"]);
  assert.equal(ran.code, 1, ran.err);
  assert.equal(ran.out, [
    "Your plan's week is at 99% (the limit for hand-offs is 70%), so 2 hand-offs wait. Nothing was changed.",
    `Ended session ${gone.ref} on ${lost.ref}: its Rex pane was gone.`,
  ].join("\n"));
  assert.equal(copiesIn(folder).length, 1, "the day's copy");
  assert.equal(store.handoffsDue(HANDOFF_STARTER).length, 2, "both still due");
});

test("during a failed read, gone sessions are still ended and the day's copy still tried, and a copy that fails leaves the 2 as it is", async (t) => {
  const stand = standIns(t);
  const { store, folder } = scratchStore(t);
  const lost = store.addTask(window, { title: "Sort the receipts" });
  store.handOff(window, lost.id, "writer", minutes(store, -60));
  const gone = store.startSession(app("hand-off"), lost.id, "writer", { handoff: true }).session;
  const waiting = store.addTask(window, { title: "Check the budget" });
  store.handOff(window, waiting.id, "trainer", minutes(store, -1));
  const order: string[] = [];
  const launcher: Launcher = {
    async start() {
      throw new Error("nothing starts during a hold");
    },
    async endGone(): Promise<SessionRecord[]> {
      order.push("end gone");
      return [store.endSession({ kind: "app", why: "its Rex pane is gone" }, gone.id)];
    },
    async usage() {
      order.push("usage");
      return { unreadable: "Claude Code's /usage report ended with code 1" };
    },
  };
  // A plain file where the copies go, so no copy can be made.
  writeFileSync(copiesFolder(folder), "not a folder\n");
  const ran = await command(store, launcher, () => stand.setup(folder));
  assert.deepEqual(order, ["end gone", "usage"]);
  assert.equal(ran.code, 2, "the failed read's 2, whatever the copy does");
  assert.equal(ran.out, "");
  const [first, ended, copy, ...more] = ran.err.split("\n");
  assert.equal(first, "Couldn't read your plan's usage, so 2 hand-offs wait. Claude Code's /usage report ended with code 1. Nothing was changed.", "the reason first, for the heartbeat's log");
  assert.equal(ended, `Ended session ${gone.ref} on ${lost.ref}: its Rex pane was gone.`);
  assert.match(copy!, /^Couldn't make today's copy of your tasks \(.+\)\. The next check tries again\.$/);
  assert.deepEqual(more, []);
  assert.equal(store.handoffsDue(HANDOFF_STARTER).length, 2, "both still due");
});

test("a claude that is a script run by node, with node only in its own folder (as npm installs it), still reads usage", async (t) => {
  const stand = standIns(t);
  const folder = join(scratchFolder(t), "npm-bin");
  mkdirSync(folder);
  symlinkSync(process.execPath, join(folder, "node"));
  // The stand-in's own program, started the way npm's claude is: through env, which looks for node on the PATH.
  const claude = join(folder, "claude");
  writeFileSync(claude, readFileSync(stand.claude, "utf8").replace(/^#!.*\n/, "#!/usr/bin/env node\n"));
  chmodSync(claude, 0o755);
  for (const system of ["/usr/bin", "/bin", "/usr/sbin", "/sbin"]) assert.equal(existsSync(join(system, "node")), false, `no node in ${system}`);
  assert.deepEqual(await readUsage(claude, { seconds: 15 }), { week: 12, fiveHours: 3 });
  const [call] = lines(join(folder, "usage-calls.jsonl"));
  assert.equal(call!.env.PATH, `${folder}:/usr/bin:/bin:/usr/sbin:/sbin`);
});

test("a report that leaves a program running on its output is read at once, and that program is stopped", async (t) => {
  const stand = standIns(t);
  stand.usageMode("leaves a helper");
  // Well past the time limit's reach: had it waited for the helper, this would be "didn't answer".
  assert.deepEqual(await readUsage(stand.claude, { seconds: 15 }), { week: 12, fiveHours: 3 });
  const helper = Number(readFileSync(join(stand.folder, "usage-helper.pid"), "utf8"));
  assert.ok(helper > 0);
  await eventually(() => !alive(helper), 5_000, "the program claude left behind is stopped");
});

test("a meter whose reset time has passed counts as 0: its window has started again", async (t) => {
  const now = Date.parse("2026-11-30T12:00:00Z");
  const report = (limits: unknown) => JSON.stringify({ type: "assistant", usage_report: { rate_limits: { limits } } });
  const rows = (session: unknown, week: unknown) => [{ kind: "session", percent: 95, resets_at: session }, { kind: "weekly_all", percent: 80, resets_at: week }];
  assert.deepEqual(parseUsage(report(rows("2026-11-30T11:00:00.462680+00:00", "2026-12-07T08:00:00.462699+00:00")), now), { week: 80, fiveHours: 0 }, "the 5-hour window reset an hour ago");
  assert.deepEqual(parseUsage(report(rows("2026-11-30T13:00:00+00:00", "2026-11-30T12:00:00Z")), now), { week: 0, fiveHours: 95 }, "the week reset just now");
  assert.deepEqual(parseUsage(report(rows("2026-11-30T13:00:00+00:00", "2026-12-07T08:00:00+00:00")), now), { week: 80, fiveHours: 95 }, "both still to come");
  assert.deepEqual(parseUsage(report(rows(null, "not a time")), now), { week: 80, fiveHours: 95 }, "no reset time, or one that can't be read: the figure as given");
  assert.deepEqual(parseUsage(report([{ kind: "session", percent: 95 }, { kind: "weekly_all", percent: 80 }]), now), { week: 80, fiveHours: 95 }, "no reset time at all");

  // From the report itself: a 5-hour window at 99% that has reset no longer holds; the week still does.
  const { stand, dir, env, one, two } = twoDue(t);
  stand.usageMode({ week: 90, fiveHours: 99, resetPassed: "fiveHours" });
  const held = tasks(dir, ["start-handoffs"], env);
  assert.deepEqual([held.code, held.out], [1, "Your plan's week is at 90% (the limit for hand-offs is 70%), so 2 hand-offs wait. Nothing was changed.\n"], held.err);
  stand.usageMode({ week: 10, fiveHours: 99, resetPassed: "fiveHours" });
  stand.claudeMode("wait");
  const ran = tasks(dir, ["start-handoffs"], env);
  assert.deepEqual([ran.code, ran.out], [0, `Started Writer on ${one.ref} in Rex: Draft the newsletter\nStarted Trainer on ${two.ref} in Rex: Check the budget\n`], ran.err);
});

test("usage isn't read when nothing could start: none due, today's cap reached, or no Claude Code on this Mac", async (t) => {
  const stand = standIns(t);
  const { store, folder } = scratchStore(t, { now: () => new Date() });
  let asked = 0;
  const launcher: Launcher = {
    async start(s, _setup, actor, taskId, agent, opts) {
      try {
        return { ok: true, session: s.startSession(actor, taskId, agent, opts).session };
      } catch (error) {
        if (error instanceof StoreError) return { ok: false, code: error.code, message: error.message };
        throw error;
      }
    },
    endGone: async () => [],
    usage: async () => (asked++, { week: 0, fiveHours: 0 }),
  };
  const setup = () => stand.setup(folder);
  await startDueHandoffs(store, setup, launcher);
  assert.equal(asked, 0, "none due");

  // Today's one hand-off session used already, with a cap of one.
  const earlier = store.addTask(window, { title: "Earlier" });
  store.handOff(window, earlier.id, "writer", minutes(store, -5));
  const used = store.startSession(app("hand-off"), earlier.id, "writer", { handoff: true }).session;
  store.endSession(app("done"), used.id);
  const task = store.addTask(window, { title: "Draft" });
  store.handOff(window, task.id, "writer", minutes(store, -1));
  const capped = await startDueHandoffs(store, setup, launcher, 1);
  // The ended one is due again for its second try: both wait for tomorrow.
  assert.deepEqual([asked, capped.overCap.length], [0, 2], "today's cap reached");

  const noClaude = await startDueHandoffs(store, () => stand.setup(folder, { claude: join(folder, "no-claude-here") }), launcher);
  assert.equal(asked, 0, "no Claude Code: the start says so itself");
  assert.equal(noClaude.started.length, 2, "the stand-in launcher started them; the real one would refuse");
});

test("the reading, on its own: the two meters by kind, and a missing or unreadable one holds", () => {
  const report = (limits: unknown) => JSON.stringify({ type: "assistant", usage_report: { rate_limits: { limits } } });
  assert.deepEqual(parseUsage(report([{ kind: "session", percent: 40 }, { kind: "weekly_all", percent: 71 }, { kind: "weekly_scoped", percent: 99 }])), { week: 71, fiveHours: 40 });
  // The last report counts; lines that aren't JSON, or aren't the assistant's, are passed over.
  const two = ["not json", report([{ kind: "session", percent: 1 }, { kind: "weekly_all", percent: 1 }]), report([{ kind: "session", percent: 2 }, { kind: "weekly_all", percent: 3 }]), '{"type":"result"}'].join("\n");
  assert.deepEqual(parseUsage(two), { week: 3, fiveHours: 2 });
  assert.match((parseUsage(report([{ kind: "session", percent: "40" }, { kind: "weekly_all", percent: 1 }])) as { unreadable: string }).unreadable, /no figure for the 5-hour window$/);
  assert.match((parseUsage(report([{ kind: "session", percent: 4 }])) as { unreadable: string }).unreadable, /no figure for the week$/);
  assert.match((parseUsage(JSON.stringify({ type: "assistant", usage_report: {} })) as { unreadable: string }).unreadable, /gave no limits\. Is it signed in with your plan\?$/);
  assert.match((parseUsage("") as { unreadable: string }).unreadable, /gave no usage/);

  // Just under each line starts; at it holds.
  assert.equal(holdFor({ week: 69.9, fiveHours: 84.9 }), null);
  assert.ok(holdFor({ week: 70, fiveHours: 0 }));
  assert.ok(holdFor({ week: 0, fiveHours: 85 }));
  assert.ok(holdFor({ unreadable: "no answer" }));
  assert.equal(holdFor({ week: 50, fiveHours: 0 }, { week: 50, fiveHours: 85 }), "Your plan's week is at 50% (the limit for hand-offs is 50%)", "a new user's own number");
});

test("stopped while it reads, it removes its folder and stops the report's program", async (t) => {
  const stand = standIns(t);
  const temp = join(scratchFolder(t), "tmp");
  mkdirSync(temp);
  stand.usageMode("no answer");
  const usage = join(import.meta.dirname, "..", "src", "launch", "usage.ts");
  const child = spawn(process.execPath, ["--input-type=module", "-e", `import { readUsage } from ${JSON.stringify(usage)}; await readUsage(${JSON.stringify(stand.claude)}, { seconds: 60 });`], {
    env: { ...process.env, TMPDIR: temp },
    stdio: "ignore",
  });
  const ended = new Promise<number | null>((resolve) => child.on("exit", (code) => resolve(code)));
  t.after(() => void (child.exitCode === null && child.kill("SIGKILL")));
  await eventually(() => stand.usageCalls().length === 1, 10_000, "the report asked for");
  assert.equal(readdirSync(temp).length, 1, "its folder, while it runs");
  child.kill("SIGTERM");
  assert.equal(await ended, 143);
  assert.deepEqual(readdirSync(temp), [], "nothing left in the temporary folder");
  await eventually(() => !alive(stand.usageCalls()[0]!.pid), 5_000, "the report's program stopped");
});

function lines(file: string): { env: Record<string, string> }[] {
  return readFileSync(file, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l));
}

function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}
