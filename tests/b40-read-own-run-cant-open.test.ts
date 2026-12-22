// Batch 40 read, lens (a): a run of Brega's own scheduler that can't open the
// tasks file exits 2 and leaves no note at all (src/cli/run.ts opens the file
// before src/cli/handoffs.ts, startHandoffs, writes the note). Its output goes
// to /dev/null, so Settings' row and doctor are the only places that could
// say so (B39-3: "a 2 also leaves a fixed code in the run's note"), and they
// say nothing: the row reads "Brega's own scheduler starts them" while no
// hand-off can start.
// A made-up home, a throwaway data folder and the repo's stand-ins only.
import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { HANDOFFS_RAN, handoffsHeld } from "../src/launch/scheduler.ts";
import { OWN_LABEL, OWN_RUN_ENV, ownPlist } from "../src/launch/own-scheduler.ts";
import { schedulerShown } from "../src/main/scheduler-switch.ts";
import { checkScheduler } from "../src/cli/doctor.ts";
import { databaseFile } from "../src/store/index.ts";
import { madeUpApp } from "./helpers/launchctl-standin.ts";
import { standIns } from "./helpers/launch-standins.ts";
import { scratchFolder } from "./helpers/scratch.ts";
import { tasks } from "./helpers/cli-run.ts";

test("B40: with Brega's own scheduler, a run that can't open the tasks file leaves the failed code, which Settings and doctor show", (t) => {
  const stand = standIns(t);
  const dir = scratchFolder(t);
  const env: Record<string, string> = { ...stand.handoffEnv(dir), PATH: "/usr/bin:/bin", [OWN_RUN_ENV]: "1" };
  const app = madeUpApp(t);
  // Brega's own scheduler is on in this made-up home: its file is there.
  const agents = join(env.HOME!, "Library", "LaunchAgents");
  mkdirSync(agents, { recursive: true });
  writeFileSync(join(agents, `${OWN_LABEL}.plist`), ownPlist(app.command));
  const looking: NodeJS.ProcessEnv = { ...process.env, HOME: env.HOME, TASKS_DATA_DIR: dir, TASKS_APPS_DIR: app.apps };
  // The tasks file is there and can't be opened: not a database.
  writeFileSync(databaseFile(dir), "This is not a tasks file.\n".repeat(200));

  const ran = tasks(dir, ["start-handoffs"], env);
  assert.equal(ran.code, 2, `the run failed (stderr: ${ran.err})`);
  assert.equal(ran.out, "", "it started nothing");

  assert.ok(existsSync(join(dir, HANDOFFS_RAN)), "the run left its note, though it couldn't open the tasks file");
  assert.equal(handoffsHeld(dir), "failed", "the note says the check failed");
  const row = schedulerShown(looking, dir);
  assert.deepEqual([row.state, row.held], ["own", "failed"], "Settings' row says the last check failed");
  assert.equal(checkScheduler(null, looking).inOrder, false, "doctor says hand-offs aren't in order");
});
