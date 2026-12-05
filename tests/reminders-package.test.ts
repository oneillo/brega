// Batch 33, item 1: the Reminders helper is packaged inside Brega.app as a
// small app of its own: in Contents/Helpers, under its own ID derived from
// the app's, with Brega's name, a background app with no Dock icon, with
// the line macOS shows when it asks (in its Info.plist and the app's), and
// signed with the app so the whole app still verifies. Nothing here runs the
// helper: it reads its Info.plist and signature only.
import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { APP_ID, APP_NAME } from "../src/name.ts";
import { HELPER_APP, HELPER_BUILT, HELPER_ID, HELPER_PROGRAM, USAGE_LINE } from "../src/reminders/place.ts";
import { EM_DASH } from "./helpers/cli-run.ts";
import { packageForThisFile, plist } from "./install-helpers.ts";

const built = packageForThisFile();
const helper = join(built.app, "Contents", "Helpers", HELPER_APP);

test("the helper is its own background app inside Brega.app, with its own ID and Brega's name", () => {
  const info = plist(join(helper, "Contents", "Info.plist"));
  assert.equal(HELPER_ID, `${APP_ID}.reminders`);
  assert.equal(info.CFBundleIdentifier, HELPER_ID);
  assert.equal(info.CFBundleName, APP_NAME);
  assert.equal(info.CFBundleDisplayName, APP_NAME);
  assert.equal(info.CFBundlePackageType, "APPL");
  assert.equal(info.CFBundleExecutable, HELPER_PROGRAM);
  assert.equal(info.LSUIElement, true, "no Dock icon, no menu bar");
  const program = join(helper, "Contents", "MacOS", HELPER_PROGRAM);
  assert.ok(statSync(program).mode & 0o100, "its program can run");
  // Built for this Mac's kind of chip, as the app is.
  const archs = spawnSync("/usr/bin/lipo", ["-archs", program], { encoding: "utf8" });
  assert.equal(archs.stdout.trim(), process.arch === "arm64" ? "arm64" : "x86_64");
  // It has no build stamp, so a new build of Brega from an unchanged helper keeps it the same app to macOS.
  assert.equal(info.BuildCommit, undefined);
});

test("the line macOS shows when it asks is in the helper's Info.plist and the app's, in plain words", () => {
  for (const file of [join(helper, "Contents", "Info.plist"), built.infoPlist]) {
    const info = plist(file);
    assert.equal(info.NSRemindersFullAccessUsageDescription, USAGE_LINE, file);
    assert.equal(info.NSRemindersUsageDescription, USAGE_LINE, file);
  }
  assert.ok(USAGE_LINE.startsWith(APP_NAME));
  assert.ok(!USAGE_LINE.includes(EM_DASH));
  assert.ok(USAGE_LINE.length < 160, "one short line");
});

test("the helper is signed with the app, and the whole app verifies", () => {
  const signed = spawnSync("/usr/bin/codesign", ["-dv", helper], { encoding: "utf8" });
  assert.equal(signed.status, 0, signed.stderr);
  assert.match(signed.stderr, new RegExp(`^Identifier=${HELPER_ID.replace(/\./g, "\\.")}$`, "m"));
  const verified = spawnSync("/usr/bin/codesign", ["--verify", "--deep", "--strict", built.app], { encoding: "utf8" });
  assert.equal(verified.status, 0, verified.stderr);
});

test("the helper's built program isn't left among the app's own files as well", () => {
  const dist = join(built.app, "Contents", "Resources", "app", "dist");
  assert.ok(!existsSync(join(dist, HELPER_BUILT)));
  assert.deepEqual(readdirSync(join(built.app, "Contents", "Helpers")), [HELPER_APP]);
});
