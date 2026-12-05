// tasks start-handoffs, the way the heartbeat runs it: as a program, with the
// exit codes a check uses. Who may run it (not a session the app started),
// that a test can never reach the real Rex or Claude Code, and that the
// built command runs on the app's own runtime with no Node and no Homebrew.
import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readdirSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { build } from "esbuild";
import { childEnv, scratchFolder } from "./helpers/scratch.ts";
import { EM_DASH, assertFailsPlainly, storeIn, tasks } from "./helpers/cli-run.ts";
import { window as you } from "./helpers/store-setup.ts";

const minutesFromNow = (minutes: number) => new Date(Date.now() + minutes * 60_000);

test("help names it, and says something must run it on a schedule (Batch 14: the heartbeat isn't assumed)", (t) => {
  const ran = tasks(scratchFolder(t), ["help"]);
  assert.equal(ran.code, 0, ran.err);
  assert.match(ran.out, /tasks start-handoffs +Start them, each in Rex\. Something must run this on a schedule, such as a launchd job\./);
  assert.ok(!ran.out.includes(EM_DASH));
});

test("nothing due: exits 1, in plain words and in JSON, and makes nothing", (t) => {
  const dir = scratchFolder(t);
  const store = storeIn(t, dir);
  const later = store.addTask(you, { title: "Plan next week" });
  store.handOff(you, later.id, "writer", minutesFromNow(60));

  const plain = tasks(dir, ["start-handoffs"]);
  assert.deepEqual([plain.code, plain.out, plain.err], [1, "No hand-offs are due.\n", ""]);
  const json = tasks(dir, ["start-handoffs", "--json"]);
  assert.equal(json.code, 1, json.err);
  const said = JSON.parse(json.out);
  assert.deepEqual(Object.keys(said), ["started", "failed", "waitUntilTomorrow", "waitForRex", "waitForUsage", "usageHold", "ended", "problem"]);
  for (const list of ["started", "failed", "waitUntilTomorrow", "waitForRex", "waitForUsage", "ended"]) assert.deepEqual(said[list], [], list);
  assert.equal(said.usageHold, null, "nothing due, so usage wasn't read");
  // Here the test gives no stand-in for Rex, so it couldn't look for gone sessions: said, but nothing was due, so no failure.
  assert.equal(said.problem, "A test must set TASKS_REX to a stand-in for Rex.");
  assert.deepEqual(store.sessions(you), []);
});

test("a session the app started can't run it, with or without the agent's mark: exits 2, before the file is opened", (t) => {
  const dir = scratchFolder(t);
  const store = storeIn(t, dir);
  const own = store.addTask(you, { title: "Read the inbox" });
  const { token } = store.startSession({ kind: "app", why: "hand-off" }, own.id, "claude");
  const due = store.addTask(you, { title: "Draft the newsletter" });
  store.handOff(you, due.id, "writer", minutesFromNow(-1));
  const says = /^This session was started by Brega, so it can't start hand-offs\. Whatever runs tasks start-handoffs on a schedule starts them\.$/m;

  const envs: Record<string, string>[] = [{ TASKS_SESSION_TOKEN: token }, { TASKS_SESSION_TOKEN: token, CLAUDECODE: "1" }, { TASKS_SESSION_TOKEN: "made-up" }];
  for (const env of envs) {
    assertFailsPlainly(tasks(dir, ["start-handoffs"], env), says);
  }
  // Not even into a folder with no tasks yet: nothing is made there.
  const empty = scratchFolder(t);
  assertFailsPlainly(tasks(empty, ["start-handoffs"], { TASKS_SESSION_TOKEN: token }), says);
  assert.deepEqual(readdirSync(empty), []);

  const still = store.getTask(you, due.id);
  assert.deepEqual([still.status, still.handoffTries, still.handoffAt !== null], ["open", 0, true]);
  assert.equal(store.sessions(you).length, 1, "only the session made above");
});

test("a Claude Code shell in a session you started may run it: it starts only what is due anyway", (t) => {
  const dir = scratchFolder(t);
  const ran = tasks(dir, ["start-handoffs"], { CLAUDECODE: "1" });
  assert.deepEqual([ran.code, ran.out, ran.err], [1, "No hand-offs are due.\n", ""]);
});

test("under the test runner it never finds the real Rex or Claude Code: a due hand-off fails plainly and stays due", (t) => {
  const dir = scratchFolder(t);
  const store = storeIn(t, dir);
  const due = store.addTask(you, { title: "Draft the newsletter" });
  store.handOff(you, due.id, "writer", minutesFromNow(-1));
  assertFailsPlainly(tasks(dir, ["start-handoffs"]), /^A test must set TASKS_REX to a stand-in for Rex\.$/m);
  const still = store.getTask(you, due.id);
  assert.deepEqual([still.status, still.handoffTries, still.handoffAt !== null], ["open", 0, true], "no try was used");
  assert.deepEqual(store.sessions(you), []);
});

test("built as the app ships it, it runs on the app's own runtime with only /usr/bin and /bin on the PATH", async (t) => {
  const scratch = scratchFolder(t);
  const bundle = join(scratch, "cli.cjs");
  // As scripts/build.mjs builds dist/cli.cjs.
  await build({
    entryPoints: [join(import.meta.dirname, "..", "src", "cli", "main.ts")],
    outfile: bundle,
    bundle: true,
    platform: "node",
    format: "cjs",
    target: "node24",
    external: ["electron"],
    logLevel: "warning",
  });
  const runtime = createRequire(import.meta.url)("electron") as string;
  const run = (env: Record<string, string> = {}) => {
    const ran = spawnSync(runtime, [bundle, "start-handoffs"], {
      env: { ...childEnv(join(scratch, "data"), env), PATH: "/usr/bin:/bin", ELECTRON_RUN_AS_NODE: "1" },
      encoding: "utf8",
      timeout: 30_000,
    });
    if (ran.error) throw ran.error;
    return { code: ran.status, out: ran.stdout, err: ran.stderr };
  };
  assert.deepEqual(run(), { code: 1, out: "No hand-offs are due.\n", err: "" });
  assertFailsPlainly(run({ TASKS_SESSION_TOKEN: "made-up" }), /can't start hand-offs/);
});
