// Batch 38, item 1: `tasks doctor`'s line for hand-offs says who starts them
// on this Mac, and names Brega's own launch agent when the app it runs is
// gone (moved or removed), runs another tasks than the installed app's, or
// isn't one Brega wrote: the cases that aren't in order. A made-up home
// and the stand-in launchctl; the whole doctor, with this line seventh, is
// run in install-setup.test.ts. And Help names the switch.
import test from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { checkScheduler } from "../src/cli/doctor.ts";
import { HELP_BODY } from "../src/renderer/help/page.ts";
import { SCHEDULER_WORDS } from "../src/window/settings.ts";
import { markHandoffsRan } from "../src/launch/scheduler.ts";
import { OWN_LABEL, ownPlist, turnOn } from "../src/launch/own-scheduler.ts";
import { launchctlStandIn, madeUpApp } from "./helpers/launchctl-standin.ts";
import { scratchFolder } from "./helpers/scratch.ts";
import { heartbeatHome, heartbeatTimer } from "./stranger-macs.ts";

test("doctor's hand-offs line: none, something else, the heartbeat's job, Brega's own, and Brega's own with its app gone", (t) => {
  const standIn = launchctlStandIn(t);
  const app = madeUpApp(t);
  const data = scratchFolder(t);
  const env: NodeJS.ProcessEnv = { ...process.env, ...standIn.env, TASKS_DATA_DIR: data, TASKS_APPS_DIR: app.apps };

  assert.deepEqual(checkScheduler(null, env), {
    inOrder: true,
    says: 'Nothing starts them, so handed-off tasks won\'t start on their own. To have Brega start them, turn on "Start hand-offs at their time" in its Settings.',
  });

  markHandoffsRan(data);
  assert.deepEqual(checkScheduler(null, env), { inOrder: true, says: "Something on this Mac ran tasks start-handoffs in the last 2 hours." });

  turnOn(env, app.command);
  const file = join(standIn.agents, `${OWN_LABEL}.plist`);
  assert.deepEqual(checkScheduler(null, env), { inOrder: true, says: `Brega's own scheduler starts them: ${file}, every 30 minutes.` });

  heartbeatHome(join(standIn.home, ".heartbeat"), true);
  heartbeatTimer(standIn.home, "com.someone.heartbeat", join(standIn.home, ".heartbeat"));
  assert.deepEqual(checkScheduler(null, env), { inOrder: true, says: "The heartbeat's job starts them, so Brega's own steps aside: turn it off in Brega's Settings." });

  // The app it runs is gone.
  rmSync(join(app.apps, "Brega.app"), { recursive: true });
  const gone = checkScheduler(null, env);
  assert.equal(gone.inOrder, false);
  assert.equal(
    gone.says,
    `Brega's own launch agent (${file}) runs ${app.command}, which isn't there any more. It removes itself at its next run; to remove it now, turn off "Start hand-offs at their time" in Brega's Settings.`,
  );

  // A file under its label that isn't one Brega wrote: it won't remove itself, so doctor doesn't say it will (B38-S6).
  writeFileSync(file, "<plist><dict></dict></plist>");
  assert.deepEqual(checkScheduler(null, env), {
    inOrder: false,
    says: `Brega's own launch agent (${file}) isn't one Brega wrote: it doesn't run Brega's tasks start-handoffs. To remove it, turn off "Start hand-offs at their time" in Brega's Settings.`,
  });
  assert.doesNotMatch(checkScheduler(null, env).says, /removes itself/);

  rmSync(file);
  assert.deepEqual(checkScheduler(null, env), { inOrder: true, says: "The heartbeat's job starts them." });
});

test("a file of Brega's own is in order only when it runs the installed app's tasks: one that runs another tasks, there or not, isn't (B38-S4)", (t) => {
  const standIn = launchctlStandIn(t);
  const app = madeUpApp(t);
  const other = madeUpApp(t);
  mkdirSync(standIn.agents, { recursive: true });
  const file = join(standIn.agents, `${OWN_LABEL}.plist`);
  const env: NodeJS.ProcessEnv = { ...process.env, ...standIn.env, TASKS_DATA_DIR: scratchFolder(t), TASKS_APPS_DIR: app.apps };
  writeFileSync(file, ownPlist(app.command));
  assert.equal(checkScheduler(null, env).inOrder, true);
  writeFileSync(file, ownPlist(other.command));
  assert.deepEqual(checkScheduler(null, env), {
    inOrder: false,
    says: `Brega's own launch agent (${file}) runs ${other.command}, not the tasks in the installed app. To remove it, turn off "Start hand-offs at their time" in Brega's Settings.`,
  });
});

test("Help names the switch, by the words Settings shows, beside the line on hand-offs", () => {
  const line = /<li>A <strong>hand-off<\/strong>[\s\S]*?<\/li>/.exec(HELP_BODY)?.[0] ?? "";
  assert.ok(line.includes(`Brega does, once you turn on <strong>${SCHEDULER_WORDS.label}</strong> in Settings.`), line);
});
