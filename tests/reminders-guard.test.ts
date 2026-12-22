// Batch 33, item 1: no test run reaches the real Reminders, or asks macOS
// for access to them. Two guards, as no-bypass.test.ts keeps the flag that
// skips permission checks out:
// - At run time: under the test runner, the bridge reaches only a stand-in
//   named by TASKS_REMINDERS_HELPER. Without one it refuses, before any
//   folder is made or any program is started.
// - In the files: every test file that makes the bridge act itself (it
//   opens one, or runs doctor's Reminders line) uses the stand-in; no test file names the way to the real helper (the real
//   `open`, the helper inside the app), but the packaging test, which only
//   reads its Info.plist and signature; and no test that takes the runner's
//   mark out of an environment (which turns the refusal off for a program it
//   starts) has anything to do with Reminders.
import test from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { helperRoute, openBridge, REQUEST_FOLDER_PREFIX } from "../src/reminders/bridge.ts";
import { RemindersError } from "../src/reminders/types.ts";
import { TEST_ONLY } from "../src/test-settings.ts";
import { scratchFolder } from "./helpers/scratch.ts";

const TESTS = import.meta.dirname;
const THIS = "reminders-guard.test.ts";

const refusedUnderTest = (e: unknown) => e instanceof RemindersError && e.code === "failed" && e.message.includes(`A test must set ${TEST_ONLY.remindersHelper} to a stand-in`);

test("under the test runner, the bridge's only way out is a stand-in: without one it refuses", () => {
  assert.deepEqual(helperRoute({ [TEST_ONLY.remindersHelper]: "/some/stand-in" }), { kind: "stand-in", program: "/some/stand-in" });
  assert.throws(() => helperRoute({}), refusedUnderTest, "an environment with no runner's mark: the runner's own mark still counts");
  assert.throws(() => helperRoute({ ...process.env, [TEST_ONLY.remindersHelper]: "" }), refusedUnderTest);
});

test("every call on a bridge with no stand-in refuses, and starts nothing", async (t) => {
  const data = scratchFolder(t);
  const bridge = openBridge(data, { ...process.env, [TEST_ONLY.remindersHelper]: undefined });
  const folders = () => readdirSync(tmpdir()).filter((f) => f.startsWith(REQUEST_FOLDER_PREFIX));
  const before = folders();
  const calls: Promise<unknown>[] = [
    bridge.access(),
    bridge.askForAccess(),
    bridge.allLists(),
    bridge.makeList("A list"),
  ];
  for (const call of calls) await assert.rejects(call, refusedUnderTest);
  assert.deepEqual(folders(), before, "no request folder was made");
});

/** Each test file and test helper, with its text. */
function testFiles(): { file: string; text: string }[] {
  return readdirSync(TESTS, { recursive: true, encoding: "utf8" })
    .filter((f) => f.endsWith(".ts") && f !== THIS)
    .map((file) => ({ file, text: readFileSync(join(TESTS, file), "utf8") }));
}

test("every test file that makes the bridge act itself uses the stand-in", () => {
  const acts = /\bopenBridge\b|\bcheckReminders\b/;
  const files = testFiles();
  assert.ok(files.length > 50, "the test files were read");
  const without = files.filter(({ file, text }) => acts.test(text) && !text.includes("remindersStandIn") && file !== join("helpers", "reminders-standin.ts"));
  assert.deepEqual(
    without.map((f) => f.file),
    [],
  );
});

test("no test file names the way to the real helper, but the packaging test, which only reads it", () => {
  const realWay = [
    /import\s*{[^}]*\bOPEN\b[^}]*}\s*from\s*"[^"]*reminders\/bridge/,
    /\bownHelper\b/,
    /\bHELPER_PROGRAM\b/,
    /\bHELPER_APP\b/,
    /Contents\/Helpers/,
  ];
  const allowed = new Set(["reminders-package.test.ts"]);
  const found = testFiles()
    .filter(({ file }) => !allowed.has(file))
    .flatMap(({ file, text }) => realWay.filter((p) => p.test(text)).map((p) => `${file}: ${p.source}`));
  assert.deepEqual(found, []);
  // The packaging test never runs anything inside the helper: it reads its files and signature only.
  const pkg = readFileSync(join(TESTS, "reminders-package.test.ts"), "utf8");
  assert.ok(!/\b(spawn|spawnSync|execFile|execFileSync|exec)\(\s*join\(helper/.test(pkg));
  // The test of the way through `open` gives it a stand-in for open, never the real one.
  const bridgeTest = readFileSync(join(TESTS, "reminders-bridge.test.ts"), "utf8");
  assert.ok(!bridgeTest.includes(["/usr", "bin", "open"].join("/")));
});

test("no test that changes the test runner's mark in an environment touches Reminders", () => {
  // A few tests take the mark out for a program they start (a nested test
  // run, a check that the data folder is refused), or set their own. Such a
  // program isn't refused the real helper by the mark, so none of them may
  // have anything to do with Reminders.
  const mark = ["NODE", "TEST", "CONTEXT"].join("_");
  const found = testFiles()
    .filter(({ text }) => text.includes(mark) && /reminder/i.test(text))
    .map(({ file }) => file);
  assert.deepEqual(found, []);
});
