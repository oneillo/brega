// The roadmap's check for hand-offs, end to end with stand-ins for `rex` and
// `claude` (helpers/launch-standins.ts): a task handed to an agent for a
// minute from now is started by the hand-off check once its minute has
// passed, and ends done with a summary. The check runs as the heartbeat runs
// it: the tasks command, with only /usr/bin and /bin on the PATH, and it
// exits while the session runs on in its pane.
import test from "node:test";
import assert from "node:assert/strict";
import { standIns } from "./helpers/launch-standins.ts";
import { scratchFolder } from "./helpers/scratch.ts";
import { storeIn, tasks } from "./helpers/cli-run.ts";
import { setHandoffTimeBehindTheStore } from "./helpers/cli-database.ts";
import { eventually } from "./helpers/window.ts";
import { window as you } from "./helpers/store-setup.ts";

test("a task handed to an agent for a minute from now is started by the hand-off check and ends done with a summary", async (t) => {
  const stand = standIns(t);
  const dir = scratchFolder(t);
  // The stand-in agent finishes its task through the connector it was given.
  stand.claudeMode("finish");
  const env = { ...stand.handoffEnv(dir), PATH: "/usr/bin:/bin" };
  const store = storeIn(t, dir);
  const task = store.addTask(you, { title: "Draft the newsletter" });
  store.handOff(you, task.id, "writer", new Date(Date.now() + 60_000));

  // Not yet: the check finds nothing to start.
  const early = tasks(dir, ["start-handoffs"], env);
  assert.deepEqual([early.code, early.out], [1, "No hand-offs are due.\n"], early.err);

  // A minute later (moved on in the file, so the test doesn't wait a minute).
  setHandoffTimeBehindTheStore(store.file, task.id, new Date(Date.now() - 1_000));
  const ran = tasks(dir, ["start-handoffs"], env);
  assert.equal(ran.code, 0, ran.err);
  assert.equal(ran.out, `Started Writer on ${task.ref} in Rex: Draft the newsletter\n`);
  assert.equal(stand.rexState().panes.length, 1, "in a tab in Rex, which runs on after the check has exited");

  // The stand-in agent finishes it, and the session ends.
  await eventually(() => store.getTask(you, task.id).status === "done" && store.sessions(you, { live: true }).length === 0, 15_000, "the task done and its session ended");
  const now = store.getTask(you, task.id);
  assert.equal(now.toReview, true, "in Review, under Finished by agents");
  assert.equal(now.finishedBy?.kind, "started session");
  assert.equal(now.finishedBy?.attended, false);
  const [session] = store.sessions(you, { taskId: task.id });
  assert.deepEqual([session!.handoff, session!.attended, session!.endedUnfinished], [true, false, false]);
  assert.ok(session!.endedAt, "the session ended");
  assert.ok(store.trail(you, task.id).some((line) => line.kind === "done" && line.text.includes("Drafted it and saved it as a draft.")));

  // Nobody watched it, so it had only its own connector, and the guard.
  const call = stand.claudeCalls()[0]!;
  assert.ok(call.args.includes("--strict-mcp-config"));
  assert.ok(call.args.includes("--settings"));
});
