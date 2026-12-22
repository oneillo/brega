// The list of settings only tests and trial runs take, written out, and the
// one that names a stand-in for the Reminders helper, in the app people
// install (security review, W-10). It is tried here and not in
// tests/shipped-app.test.ts because that file takes the test runner's mark out
// for some programs, and no such test may touch Reminders
// (tests/reminders-guard.test.ts).
import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { join } from "node:path";
import { build } from "esbuild";
import { helperRoute } from "../src/reminders/bridge.ts";
import { TEST_ONLY } from "../src/test-settings.ts";
import { scratchFolder } from "./helpers/scratch.ts";

const ROOT = join(import.meta.dirname, "..");

test("the settings only tests take are these: a new one is added here on purpose", () => {
  assert.deepEqual(Object.values(TEST_ONLY).sort(), [
    "TASKS_AGENTS_DIR",
    "TASKS_APPS_DIR",
    "TASKS_BIN_DIR",
    "TASKS_CLAUDE",
    "TASKS_CORILLO",
    "TASKS_DATA_DIR",
    "TASKS_HIDDEN",
    "TASKS_LAUNCHCTL",
    "TASKS_LINKS_HOME",
    "TASKS_OPEN",
    "TASKS_REMINDERS_HELPER",
    "TASKS_REX",
    "TASKS_TEST_GIVE_UP_MS",
    "TASKS_TEST_KEYS_TAKEN",
    "TASKS_TEST_NOW",
    "TASKS_TEST_REGION",
  ]);
});

test("the app people install doesn't take a stand-in for the Reminders helper, which the repo's build does", async (t) => {
  const { noTestSettings } = await import(join(ROOT, "scripts", "no-test-settings.mjs"));
  const outfile = join(scratchFolder(t), "bridge.cjs");
  await build({ entryPoints: [join(ROOT, "src", "reminders", "bridge.ts")], outfile, bundle: true, platform: "node", format: "cjs", target: "node24", logLevel: "error", plugins: [noTestSettings] });
  const shipped = createRequire(import.meta.url)(outfile) as { helperRoute: typeof helperRoute };
  const env = { TASKS_REMINDERS_HELPER: "/some/stand-in" };
  assert.deepEqual(helperRoute(env), { kind: "stand-in", program: "/some/stand-in" });
  assert.throws(() => shipped.helperRoute(env), /This Brega takes no test settings/);
});
