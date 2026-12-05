// Batch 30, item 1: every test file has a time limit (tests/helpers/time-limit.ts).
// A planted file that never ends is run with a short limit, the two ways a
// real test file gets it: a window test file run by itself, with nothing
// added to the command (tests/helpers/window.ts brings the limit), and a file
// with no window run the way ./check runs it (--import). Each fails within
// the limit, with one line naming it, and leaves no process behind: not the
// window, its helpers, nor a plain program it started. Each is asked to stop
// first (SIGTERM), so the app removes the folder Chromium keeps its one-copy
// lock's socket in, and only what is still running a moment later is
// stopped hard (B39-21: a hard stop left one such folder in the system temp
// folder on every run).
import test, { type TestContext } from "node:test";
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { pathToFileURL } from "node:url";
import { scratchFolder, childEnv } from "./helpers/scratch.ts";
import { descendantsOf } from "./helpers/processes.ts";
import { LIMIT_SECONDS, LIMIT_SETTING } from "./helpers/time-limit.ts";
import { eventually, ROOT } from "./helpers/window.ts";

const alive = (pid: number): boolean => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

type Planted = { sleep: number; app: number | null; socket: string | null; all: number[] };

/** Run the planted file in a runner of its own, as ./check starts one, and wait for it to end. */
async function runPlanted(t: TestContext, limit: number, options: { app: boolean; args: string[] }) {
  // The run's own temp folder, so whatever the stopped file leaves is removed with it.
  const folder = scratchFolder(t);
  const pidsFile = join(folder, "pids");
  const env = childEnv(folder, { [LIMIT_SETTING]: String(limit), TMPDIR: folder, PLANTED_PIDS: pidsFile });
  if (options.app) env.PLANTED_APP = "1";
  delete env.NODE_TEST_CONTEXT;
  delete env.TASKS_DATA_DIR;

  const started = Date.now();
  const runner = spawn(process.execPath, ["--test", ...options.args, "--test-reporter=spec", "tests/helpers/never-ends.ts"], {
    cwd: ROOT,
    env,
    stdio: ["ignore", "pipe", "pipe"],
  });
  let said = "";
  runner.stdout.on("data", (chunk) => (said += chunk));
  runner.stderr.on("data", (chunk) => (said += chunk));
  const read = (): Planted | null => {
    try {
      return JSON.parse(readFileSync(pidsFile, "utf8")) as Planted;
    } catch {
      return null;
    }
  };
  // Should this test fail, nothing it started is left running: the runner is
  // stopped if the limit didn't stop it, and every program the planted file
  // started is stopped after. The numbers are read before the folder goes.
  let planted: Planted | null = null;
  const stopAll = (): void => {
    const running = runner.exitCode === null && runner.signalCode === null;
    const known = planted ?? read();
    for (const pid of [...(running ? [...descendantsOf(runner.pid!), runner.pid!] : []), ...(known?.all ?? [])]) {
      try {
        process.kill(pid, "SIGKILL");
      } catch {
        // Already gone.
      }
    }
  };
  t.after(stopAll);
  const backstop = setTimeout(stopAll, (limit + 60) * 1000);

  const code = await new Promise<number | null>((resolve) => runner.on("close", resolve));
  clearTimeout(backstop);
  planted = read();
  return { code, said, seconds: (Date.now() - started) / 1000, planted };
}

function assertStopped(run: Awaited<ReturnType<typeof runPlanted>>, limit: number, words: string): void {
  assert.notEqual(run.code, 0, run.said);
  assert.match(
    run.said,
    new RegExp(`tests/helpers/never-ends\\.ts ran past its time limit of ${words} and was stopped, with every program still running below it\\.`),
  );
  assert.ok(run.seconds >= limit, `stopped after ${run.seconds} s, before its limit`);
  assert.ok(run.seconds < limit + 15, `stopped after ${run.seconds} s, well past its limit of ${limit} s`);
}

test("./check gives every test file the time limit, and every window test file brings it", () => {
  const check = readFileSync(join(ROOT, "check"), "utf8");
  assert.match(check, /node --test --import \.\/tests\/helpers\/time-limit\.ts /);
  assert.match(readFileSync(join(ROOT, "tests", "helpers", "window.ts"), "utf8"), /^import "\.\/time-limit\.ts";$/m);
  assert.ok(LIMIT_SECONDS >= 300, "at least five minutes, as the roadmap set");
});

test("a window test file run by itself, with nothing added, is stopped at its limit with every program below it", async (t) => {
  const limit = 20; // Long enough for the hidden window to open on a busy Mac.
  const run = await runPlanted(t, limit, { app: true, args: [] });
  assertStopped(run, limit, "20 seconds");
  const { sleep, app, socket, all } = run.planted ?? assert.fail(`the planted file wrote no numbers: ${run.said}`);
  assert.ok(app && all.includes(app), "the app was below the planted file");
  assert.ok(all.includes(sleep), "the plain program was below the planted file");
  await eventually(() => all.every((pid) => !alive(pid)), 5_000, "every program the planted file started to be gone");
  // The folder Chromium kept the app's lock socket in, in the system temp folder: the app removed it as it stopped.
  const kept = dirname(socket ?? assert.fail("the planted app kept no lock socket"));
  assert.match(basename(kept), /^scoped_dir/);
  assert.equal(existsSync(kept), false, `the app's lock folder was left behind: ${kept}`);
});

test("a test file with no window gets the limit from ./check's --import", async (t) => {
  const limit = 3;
  const run = await runPlanted(t, limit, { app: false, args: ["--import", "./tests/helpers/time-limit.ts"] });
  assertStopped(run, limit, "3 seconds");
  const { sleep, all } = run.planted ?? assert.fail(`the planted file wrote no numbers: ${run.said}`);
  assert.deepEqual(all, [sleep], "only the plain program, and not the ps that listed it");
  await eventually(() => !alive(sleep), 5_000, "the plain program to be gone");
});

test("a stop that can't list the processes, or can't say so, still ends the file with exit code 1", () => {
  const limit = pathToFileURL(join(ROOT, "tests", "helpers", "time-limit.ts")).href;
  // As in a test file, where Node's test runner catches an error and keeps
  // the process alive: only the stop's own exit can end it.
  const keepAlive = `process.on("uncaughtException", () => {}); setInterval(() => {}, 1000);`;
  const env = { ...process.env };
  delete env.NODE_TEST_CONTEXT;
  delete env[LIMIT_SETTING];
  const run = (body: string) =>
    spawnSync(process.execPath, ["--input-type=module", "-e", `import { stop } from ${JSON.stringify(limit)}; ${keepAlive} ${body}`], {
      encoding: "utf8",
      env,
      timeout: 15_000,
    });

  const noList = run(`setTimeout(() => stop(2, () => { throw new Error("no ps"); }), 50);`);
  assert.equal(noList.status, 1, `exit code ${noList.status}, signal ${noList.signal}: ${noList.stderr}`);
  assert.match(noList.stderr, /ran past its time limit of 2 seconds and was stopped/);

  const noWords = run(`import("node:fs").then((fs) => { fs.closeSync(2); setTimeout(() => stop(2, () => []), 50); });`);
  assert.equal(noWords.status, 1, `exit code ${noWords.status}, signal ${noWords.signal}`);
});
