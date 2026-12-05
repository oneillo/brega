// A start from the app as scripts/package.mjs makes it, on a Mac with no
// Node and no Homebrew: the app's own tasks command starts a due hand-off
// with only /usr/bin and /bin on the PATH, the pane's program and the
// connector run on the app's own program, and the stand-in agent finishes
// the task through that connector. Stand-ins for rex and claude
// (helpers/launch-standins.ts); the real ones are never run.
import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { realpathSync } from "node:fs";
import { join } from "node:path";
import { databaseFile, openStore } from "../src/store/index.ts";
import { standIns } from "./helpers/launch-standins.ts";
import { childEnv, scratchFolder } from "./helpers/scratch.ts";
import { eventually } from "./helpers/window.ts";
import { packageForThisFile } from "./install-helpers.ts";
import { window as you } from "./helpers/store-setup.ts";

const app = packageForThisFile();

test("the app's own command starts a hand-off whose pane and connector run on the app's own program", async (t) => {
  const stand = standIns(t);
  stand.claudeMode("finish");
  const data = scratchFolder(t);
  const store = openStore(databaseFile(data), { now: () => new Date() });
  t.after(() => store.close());
  const task = store.addTask(you, { title: "Draft the newsletter" });
  store.handOff(you, task.id, "writer");

  const ran = spawnSync(app.command, ["start-handoffs"], {
    env: { ...childEnv(data, stand.handoffEnv(data)), PATH: "/usr/bin:/bin" },
    encoding: "utf8",
    timeout: 30_000,
  });
  assert.equal(ran.status, 0, ran.stderr);
  assert.equal(ran.stdout, `Started Writer on ${task.ref} in Rex: Draft the newsletter\n`);

  // The pane runs the app's own program, in Node mode, on the pane's program shipped beside the command line.
  const pane = stand.rexState().panes[0]!;
  const real = (path: string) => realpathSync(path);
  assert.deepEqual(pane.run.slice(0, 4), ["/usr/bin/env", "ELECTRON_RUN_AS_NODE=1", real(app.binary), real(join(app.app, "Contents", "Resources", "app", "dist", "pane.cjs"))]);
  await eventually(() => store.getTask(you, task.id).status === "done" && store.sessions(you, { live: true }).length === 0, 15_000, "the task done and its session ended");
  const call = stand.claudeCalls()[0]!;
  const server = JSON.parse(call.args[call.args.indexOf("--mcp-config") + 1]!).mcpServers.tasks;
  assert.deepEqual([server.command, server.args], [real(app.binary), [real(app.connector)]], "the connector, on the app's own program");
  assert.equal(stand.claudeResults()[0]?.isError, false);
  assert.equal(store.getTask(you, task.id).finishedBy?.attended, false);
});
