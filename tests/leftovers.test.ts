// Batch 30 review: ./check removes what macOS kept for test copies of the app
// (preferences and saved window state) when a stopped test file couldn't,
// once it is an hour old. Only names starting with the test ID prefix are
// touched. Tried on a made-up Library in a scratch folder, never the real one.
import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, readdirSync, readFileSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { APP_ID } from "../src/name.ts";
import { TEST_APP_ID } from "./install-helpers.ts";
import { TEST_ID_PREFIX } from "./helpers/leftovers.ts";
import { scratchFolder } from "./helpers/scratch.ts";
import { ROOT } from "./helpers/window.ts";

test("./check sweeps test copies' preferences and saved state an hour old, and nothing else", (t) => {
  assert.equal(TEST_ID_PREFIX, `${TEST_APP_ID}.`, "the same prefix every test copy's ID has");
  assert.match(readFileSync(join(ROOT, "check"), "utf8"), /^node tests\/helpers\/leftovers\.ts "\$HOME\/Library"$/m);

  const library = join(scratchFolder(t), "Library");
  const prefs = join(library, "Preferences");
  const states = join(library, "Saved Application State");
  mkdirSync(prefs, { recursive: true });
  mkdirSync(states, { recursive: true });
  const twoHoursAgo = new Date(Date.now() - 2 * 60 * 60 * 1000);
  const make = (path: string, old: boolean, folder = false) => {
    if (folder) {
      mkdirSync(path);
      writeFileSync(join(path, "data.data"), "");
    } else writeFileSync(path, "");
    if (old) utimesSync(path, twoHoursAgo, twoHoursAgo);
  };
  make(join(prefs, `${APP_ID}.plist`), true);
  make(join(prefs, `${APP_ID}.test.111-1.plist`), true);
  make(join(prefs, `${APP_ID}.test.111-2.plist`), false);
  make(join(prefs, `${APP_ID}.testing.plist`), true);
  make(join(prefs, "com.example.other.plist"), true);
  make(join(states, `${APP_ID}.test.111-1.savedState`), true, true);
  make(join(states, `${APP_ID}.savedState`), true, true);

  const ran = spawnSync(process.execPath, ["tests/helpers/leftovers.ts", library], { cwd: ROOT, encoding: "utf8", timeout: 30_000 });
  assert.equal(ran.status, 0, ran.stderr);

  assert.deepEqual(readdirSync(prefs).sort(), [
    `${APP_ID}.plist`,
    `${APP_ID}.test.111-2.plist`,
    `${APP_ID}.testing.plist`,
    "com.example.other.plist",
  ]);
  assert.deepEqual(readdirSync(states), [`${APP_ID}.savedState`]);
});
