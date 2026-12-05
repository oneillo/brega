// Batch 21, F-3: setup, doctor and Start look for Claude Code in the same
// places. Setup and doctor share one finder (claudeCommand in
// src/install/places.ts); Start and the hand-offs have their own
// (claudeCommand in src/launch/setup.ts), which never reads the PATH. Both
// look in claudePlaces first, with the same home; setup and doctor then try
// the PATH, and doctor says when the one it found is somewhere Start won't look.
//
// Each home is made up, in a throwaway folder, with stand-in files named
// `claude` that are never run: the finders only check that a file is there
// and can be run. The search runs in a child program without the test
// runner's mark (as the data folder's own test does), because under the
// runner an unset TASKS_CLAUDE is refused, and that is tested here too.
import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { pathToFileURL } from "node:url";
import { claudeCommand as setupAndDoctorFind, PlaceError } from "../src/install/places.ts";
import { claudeCommand as startFind, runnable, SetupMissing } from "../src/launch/setup.ts";
import { scratchFolder } from "./helpers/scratch.ts";

const src = (...parts: string[]) => JSON.stringify(pathToFileURL(join(import.meta.dirname, "..", "src", ...parts)).href);

/** A stand-in file named claude at `path`, never run. */
function standIn(path: string): string {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, "#!/bin/sh\nexit 1\n");
  chmodSync(path, 0o755);
  return path;
}

interface Found {
  /** What setup and doctor use: one finder. */
  setupAndDoctor: string | null;
  /** What doctor adds to its connector line about it: nothing, or one sentence. */
  doctorAdds: string | null;
  /** What Start and the hand-offs use, or the line they say when they find none. */
  start: string;
}

/**
 * Each finder, run in a child program outside the test runner with only
 * `HOME` and `PATH` set (no TASKS_CLAUDE). Only paths are worked out.
 */
function find(home: string, path: string): Found {
  const code = [
    `import { claudeCommand as setupAndDoctor } from ${src("install", "places.ts")};`,
    `import { startLooksElsewhere } from ${src("cli", "doctor.ts")};`,
    `import { claudeCommand as start } from ${src("launch", "setup.ts")};`,
    "const found = setupAndDoctor(process.env);",
    "let started;",
    "try { started = start(process.env); } catch (error) { started = error.message; }",
    "process.stdout.write(JSON.stringify({ setupAndDoctor: found, doctorAdds: found && startLooksElsewhere(found, process.env), start: started }));",
  ].join("\n");
  const ran = spawnSync(process.execPath, ["--input-type=module", "-e", code], { env: { HOME: home, PATH: path }, encoding: "utf8", timeout: 30_000 });
  assert.equal(ran.status, 0, ran.stderr);
  return JSON.parse(ran.stdout);
}

/** The PATH Start and the hand-offs run with, from the Finder or the heartbeat. */
const BARE_PATH = "/usr/bin:/bin";

/** A Claude Code in Homebrew's folders on the Mac running the tests, which comes before ~/.claude/local and the PATH. */
const homebrews = ["/opt/homebrew/bin/claude", "/usr/local/bin/claude"].find(runnable);

const LOOKS = "they look only in ~/.local/bin/claude, /opt/homebrew/bin/claude, /usr/local/bin/claude and ~/.claude/local/claude.";

test("only in ~/.claude/local: setup and doctor find it, as Start does (they found none before)", (t) => {
  const home = join(scratchFolder(t), "home");
  const older = standIn(join(home, ".claude", "local", "claude"));
  const expected = homebrews ?? older;
  for (const path of [BARE_PATH, `${join(home, "elsewhere")}:${BARE_PATH}`]) {
    assert.deepEqual(find(home, path), { setupAndDoctor: expected, doctorAdds: "", start: expected }, path);
  }
});

test("only in a PATH folder outside Start's places: setup and doctor find it, and doctor says Start and hand-offs won't", (t) => {
  const home = join(scratchFolder(t), "home");
  const npm = standIn(join(home, ".npm-global", "bin", "claude"));
  const found = find(home, `${dirname(npm)}:${BARE_PATH}`);
  if (homebrews) {
    t.diagnostic(`This Mac has Claude Code at ${homebrews}, which all three find first.`);
    assert.deepEqual(found, { setupAndDoctor: homebrews, doctorAdds: "", start: homebrews });
    return;
  }
  assert.equal(found.setupAndDoctor, npm);
  assert.equal(found.doctorAdds, `Start and hand-offs won't find Claude Code at ~/.npm-global/bin/claude: ${LOOKS}`);
  assert.equal(
    found.start,
    "Claude Code isn't on this Mac (looked in ~/.local/bin/claude, /opt/homebrew/bin/claude, /usr/local/bin/claude, ~/.claude/local/claude). Get it at https://code.claude.com/docs",
  );
  // Start's finder never reads the PATH: the same with the bare one.
  assert.equal(find(home, BARE_PATH).start, found.start);
});

test("in ~/.local/bin and also earlier on the PATH: setup, doctor and Start all pick ~/.local/bin", (t) => {
  const home = join(scratchFolder(t), "home");
  const own = standIn(join(home, ".local", "bin", "claude"));
  const npm = standIn(join(home, ".npm-global", "bin", "claude"));
  assert.deepEqual(find(home, `${dirname(npm)}:${BARE_PATH}`), { setupAndDoctor: own, doctorAdds: "", start: own });
  assert.deepEqual(find(home, BARE_PATH), { setupAndDoctor: own, doctorAdds: "", start: own });
});

test("Start's finder is unchanged: its four places in order, with /usr/bin:/bin as the PATH or any other", (t) => {
  const home = join(scratchFolder(t), "home");
  const shellOnly = `${join(home, ".npm-global", "bin")}:${BARE_PATH}`;
  standIn(join(home, ".npm-global", "bin", "claude"));
  if (!homebrews) assert.match(find(home, BARE_PATH).start, /^Claude Code isn't on this Mac \(looked in /, "nothing in its places: none, PATH or not");
  const older = standIn(join(home, ".claude", "local", "claude"));
  for (const path of [BARE_PATH, shellOnly]) assert.equal(find(home, path).start, homebrews ?? older, path);
  const own = standIn(join(home, ".local", "bin", "claude"));
  for (const path of [BARE_PATH, shellOnly]) assert.equal(find(home, path).start, own, path);
});

test("under the test runner an unset TASKS_CLAUDE is still refused, even with Claude Code where both finders look", (t) => {
  assert.ok(process.env.NODE_TEST_CONTEXT, "this runs under the test runner");
  const home = join(scratchFolder(t), "home");
  const own = standIn(join(home, ".local", "bin", "claude"));
  const env = { HOME: home, PATH: `${dirname(own)}:${BARE_PATH}` };
  assert.throws(() => setupAndDoctorFind(env), (e: unknown) => e instanceof PlaceError && e.message === "A test must set TASKS_CLAUDE to a throwaway folder or a stand-in.");
  assert.throws(() => startFind(env), (e: unknown) => e instanceof SetupMissing && e.message === "A test must set TASKS_CLAUDE to a stand-in for Claude Code.");
  // Set, it is used as given by both.
  assert.equal(setupAndDoctorFind({ ...env, TASKS_CLAUDE: own }), own);
  assert.equal(startFind({ ...env, TASKS_CLAUDE: own }), own);
});

test("doctor compares files, not spellings: TASKS_CLAUDE naming the file a place links to, or a path with .., says nothing (review R-1)", async (t) => {
  const { startLooksElsewhere } = await import("../src/cli/doctor.ts");
  const { symlinkSync } = await import("node:fs");
  const home = join(scratchFolder(t), "home");
  const real = standIn(join(home, ".local", "share", "claude", "versions", "9.9.9"));
  mkdirSync(join(home, ".local", "bin"), { recursive: true });
  symlinkSync(real, join(home, ".local", "bin", "claude"));
  const env = { HOME: home, PATH: BARE_PATH };
  assert.equal(startLooksElsewhere(real, env), "", "the link's target");
  assert.equal(startLooksElsewhere(join(home, ".local", "share", "..", "bin", "claude"), env), "", "a path with ..");
  // A file in none of the places is still named.
  const npm = standIn(join(home, ".npm-global", "bin", "claude"));
  assert.equal(startLooksElsewhere(npm, env), `Start and hand-offs won't find Claude Code at ~/.npm-global/bin/claude: ${LOOKS}`);
});
