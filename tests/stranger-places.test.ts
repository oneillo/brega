// Batch 14, item 3: Brega on a Mac that is not the owner's. Where the code
// needs a place of the owner's, it finds it, and on the owner's Mac the result is exactly
// what it was before Batch 14:
// - the folder sessions work in comes from the work-folder file in the data
//   folder, a folder strictly inside the home folder that the guard doesn't
//   fence off, else the home folder (where a hand-off doesn't start);
// - the heartbeat's home comes from its timer in ~/Library/LaunchAgents
//   (any label), else ~/.heartbeat, and the guard keeps a session nobody
//   watches out of it and out of the folder of tools that holds it;
// - something is known to start hand-offs when a heartbeat found by its
//   timer has a job that runs `tasks start-handoffs`, or when that ran in
//   the last 2 hours;
// - Start knows before a click whether Claude Code or Rex is missing.
// Every home here is made up, in a throwaway folder: one laid out like the owner's
// (a workspace with the heartbeat in its tools folder, its timer as the
// heartbeat's installer writes it, its hand-offs job, a work-folder file),
// and one with none of it. Nothing reads the owner's own files.
import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { chmodSync, mkdirSync, realpathSync, rmSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { homedir, userInfo } from "node:os";
import { dirname, isAbsolute, join } from "node:path";
import { pathToFileURL } from "node:url";
import { COMMAND } from "../src/name.ts";
import { unwatchedArgs, unwatchedSettings } from "../src/launch/guard.ts";
import { handoffsJob, handoffsRanLately, handoffsStarter, heartbeatHomes, HANDOFFS_RAN, markHandoffsRan, timerHome } from "../src/launch/scheduler.ts";
import { CLAUDE_URL, claudePlaces, launchSetup, REX_URL, rexPlaces, startNeeds, WORK_FOLDER_FILE, workFolder } from "../src/launch/setup.ts";
import { scratchFolder } from "./helpers/scratch.ts";
import { guardBefore, heartbeatHome, heartbeatTimer, likeOwners, stranger, workFolderBefore, WORKSPACE, type MadeUpMac } from "./stranger-macs.ts";

const env = (mac: MadeUpMac, more: Record<string, string> = {}): NodeJS.ProcessEnv => ({ ...process.env, HOME: mac.home, TASKS_DATA_DIR: mac.data, ...more });

test("on a home laid out like the owner's, the guard and the work folder are exactly what they were before", (t) => {
  const mac = likeOwners(scratchFolder(t));
  assert.equal(workFolder(mac.data, mac.home), workFolderBefore(mac.home));
  assert.equal(workFolder(mac.data, mac.home), join(mac.home, WORKSPACE));
  const where = { work: workFolder(mac.data, mac.home), home: mac.home };
  assert.deepEqual(heartbeatHomes(mac.home), [mac.heartbeat]);
  assert.deepEqual(unwatchedSettings(mac.data, where), guardBefore(mac.data, where));
  assert.deepEqual(unwatchedArgs(mac.data, where).slice(5), ["--permission-mode", "manual"]);
  // The finder the window and the hand-offs use gives the same folder.
  const found = launchSetup(env(mac, { TASKS_REX: "/stand-in/rex", TASKS_CLAUDE: "/stand-in/claude", TASKS_AGENTS_DIR: "" }));
  assert.equal(found.workFolder, join(mac.home, WORKSPACE));
});

test("the same when the timer names the heartbeat where it really is, past a link on the way", (t) => {
  const mac = likeOwners(scratchFolder(t));
  const realHeartbeat = realpathSync(mac.heartbeat!);
  heartbeatTimer(mac.home, "com.someone.heartbeat", realHeartbeat);
  const where = { work: join(mac.home, WORKSPACE), home: mac.home };
  assert.deepEqual(unwatchedSettings(mac.data, where), guardBefore(mac.data, where));
});

test("on a home with none of the owner's tools, sessions work in the home folder and the guard names no heartbeat or tools folder", (t) => {
  const mac = stranger(scratchFolder(t));
  assert.equal(workFolder(mac.data, mac.home), mac.home);
  assert.deepEqual(heartbeatHomes(mac.home), []);
  const settings = unwatchedSettings(mac.data, { work: mac.home, home: mac.home });
  for (const path of settings.sandbox.filesystem.denyWrite) assert.doesNotMatch(path, /heartbeat|\/tools(\/|$)/, path);
  // What was there before minus the workspace's two places, and nothing else.
  const before = guardBefore(mac.data, { work: mac.home, home: mac.home });
  const theirs = (p: string) => p.includes(`/${WORKSPACE}/tools`);
  assert.deepEqual(settings.sandbox.filesystem.denyWrite, before.sandbox.filesystem.denyWrite.filter((p) => !theirs(p)));
  assert.deepEqual(settings.permissions.deny, before.permissions.deny.filter((p) => !theirs(p)));
  assert.deepEqual(settings.sandbox.filesystem.denyRead, before.sandbox.filesystem.denyRead);
});

test("the heartbeat is found by its timer whatever its label or home, in XML or binary, and its default home is the fallback", (t) => {
  const root = scratchFolder(t);
  const mac = stranger(root);
  // A home of its own choosing, outside the home folder, and a label of any kind; written as binary.
  const elsewhere = join(root, "elsewhere", "hb");
  heartbeatHome(elsewhere, false);
  const file = heartbeatTimer(mac.home, "org.example.timer", elsewhere, true);
  assert.equal(timerHome(file), elsewhere);
  assert.deepEqual(heartbeatHomes(mac.home), [elsewhere]);
  // The guard refuses it, and the folder that holds it.
  const settings = unwatchedSettings(mac.data, { work: mac.home, home: mac.home });
  assert.ok(settings.sandbox.filesystem.denyWrite.includes(elsewhere));
  assert.ok(settings.sandbox.filesystem.denyWrite.includes(dirname(elsewhere)));

  // A plain ~/.heartbeat with no timer: found, and only it is guarded, not the home folder that holds it.
  const plain = stranger(join(root, "plain"));
  mkdirSync(join(plain.home, ".heartbeat", "jobs"), { recursive: true });
  assert.deepEqual(heartbeatHomes(plain.home), [join(plain.home, ".heartbeat")]);
  const guarded = unwatchedSettings(plain.data, { work: plain.home, home: plain.home }).sandbox.filesystem.denyWrite;
  assert.ok(guarded.includes(join(plain.home, ".heartbeat")));
  assert.ok(!guarded.includes(plain.home), "never the whole home folder");

  // Timers of other programs, or ones that only mention it, aren't the heartbeat's.
  const other = stranger(join(root, "other"));
  mkdirSync(join(other.home, "Library", "LaunchAgents"), { recursive: true });
  writeFileSync(join(other.home, "Library", "LaunchAgents", "a.plist"), "<plist><dict><key>Comment</key><string>/x/app/bin/heartbeat</string></dict></plist>");
  writeFileSync(join(other.home, "Library", "LaunchAgents", "b.plist"), "<plist><dict><key>ProgramArguments</key><array><string>app/bin/heartbeat</string></array></dict></plist>");
  writeFileSync(join(other.home, "Library", "LaunchAgents", "c.plist"), "<plist><dict><key>ProgramArguments</key><array><string>/app/bin/heartbeat</string></array></dict></plist>");
  assert.deepEqual(heartbeatHomes(other.home), []);
});

test("a heartbeat whose home sits one level under the top of the disk is guarded, and the top of the disk isn't named as its folder", (t) => {
  const mac = stranger(scratchFolder(t));
  mkdirSync(join(mac.home, "Projects"));
  writeFileSync(join(mac.data, WORK_FOLDER_FILE), "~/Projects");
  const top = "/brega-made-up-heartbeat";
  heartbeatTimer(mac.home, "org.example.timer", top);
  assert.deepEqual(heartbeatHomes(mac.home), [top]);
  const work = workFolder(mac.data, mac.home);
  assert.equal(work, join(mac.home, "Projects"));
  const settings = unwatchedSettings(mac.data, { work, home: mac.home });
  assert.ok(settings.sandbox.filesystem.denyWrite.includes(top));
  assert.ok(!settings.sandbox.filesystem.denyWrite.includes("/"), "never the whole disk");
  assert.ok(!settings.permissions.deny.includes("Edit(//)"));
});

test("something starts hand-offs when the heartbeat has a job that runs tasks start-handoffs, switched on, or when it ran in the last 2 hours", (t) => {
  const root = scratchFolder(t);
  const owners = likeOwners(join(root, "owners"));
  assert.equal(handoffsJob([owners.heartbeat!]), true);
  assert.equal(handoffsStarter(env(owners)), true);

  const none = stranger(join(root, "none"));
  assert.equal(handoffsStarter(env(none)), false);
  // A heartbeat with no such job: still nothing.
  const bare = join(none.home, ".heartbeat");
  heartbeatHome(bare, false);
  writeFileSync(join(bare, "jobs", "news.md"), "---\nwhen: daily 07:00\ncheck: checks/news.sh\n---\nThe news.\n");
  assert.equal(handoffsStarter(env(none)), false);
  // The job switched off: nothing.
  writeFileSync(join(bare, "jobs", "handoffs.md"), `---\nwhen: every 30m\nagent: none\ncheck: /usr/local/bin/${COMMAND} start-handoffs\nenabled: no\n---\n`);
  assert.equal(handoffsStarter(env(none)), false);
  // Switched on, under any name, with the command named any way, but no timer runs the heartbeat (one
  // uninstalled keeps its jobs, or a job file was planted): nothing starts it (Batch 38 review, B38-S1).
  writeFileSync(join(bare, "jobs", "handoffs.md"), `---\nwhen: every 30m\nagent: none\ncheck: ${COMMAND} start-handoffs\n---\n`);
  assert.equal(handoffsStarter(env(none)), false);
  // With its timer: something does.
  heartbeatTimer(none.home, "org.example.timer", bare);
  assert.equal(handoffsStarter(env(none)), true);

  // A run of tasks start-handoffs counts for 2 hours.
  const ran = stranger(join(root, "ran"));
  assert.equal(handoffsStarter(env(ran)), false);
  markHandoffsRan(ran.data);
  assert.equal(handoffsRanLately(ran.data), true);
  assert.equal(handoffsStarter(env(ran)), true);
  const threeHoursAgo = new Date(Date.now() - 3 * 60 * 60_000);
  utimesSync(join(ran.data, HANDOFFS_RAN), threeHoursAgo, threeHoursAgo);
  assert.equal(handoffsStarter(env(ran)), false);
});

test("under the test runner the owner's own home folder is never looked in", () => {
  const own = userInfo().homedir;
  assert.deepEqual(heartbeatHomes(own), []);
  assert.equal(handoffsStarter({ ...process.env, HOME: own, TASKS_DATA_DIR: "/nowhere/brega-data" }), null, "it can't tell, and says nothing");
  assert.equal(homedir() === own ? heartbeatHomes().length : 0, 0);
});

test("the work-folder file: one line, a full path or one from ~/, naming a folder strictly inside the home folder; anything else and sessions work in the home folder", (t) => {
  const root = scratchFolder(t);
  const mac = stranger(root);
  const projects = join(mac.home, "Projects");
  mkdirSync(join(projects, "deep"), { recursive: true });
  const outside = join(root, "Volumes", "Work");
  mkdirSync(outside, { recursive: true });
  writeFileSync(join(mac.home, "a-file.txt"), "x");
  mkdirSync(join(mac.data, "copies"), { recursive: true });
  symlinkSync(projects, join(mac.home, "linked"));
  symlinkSync(outside, join(mac.home, "out"));
  // Folders whose names hold a character the guard can't name exactly: there, but refused for the name.
  const odd = ["x{", "x}", "x*", "x?", "x[", "x]"];
  for (const name of odd) mkdirSync(join(mac.home, name));
  // The places the guard fences off, each there.
  const fenced = [".claude", ".claude/projects", ".local", ".local/share", "Library/LaunchAgents", ".ssh", ".ssh/keys", ".aws", ".config/gh", "Library/Keychains"];
  for (const place of fenced) mkdirSync(join(mac.home, place), { recursive: true });
  // A heartbeat in a folder of tools, found by its timer.
  const heartbeat = join(mac.home, "Code", "tools", "heartbeat");
  heartbeatHome(heartbeat, false);
  heartbeatTimer(mac.home, "org.example.timer", heartbeat);
  mkdirSync(join(mac.home, "Code", "tools", "scripts"));
  const named = (text: string) => {
    writeFileSync(join(mac.data, WORK_FOLDER_FILE), text);
    return workFolder(mac.data, mac.home);
  };
  // Used.
  assert.equal(named("~/Projects\n"), projects);
  assert.equal(named("  ~/Projects/  \n"), projects, "spaces round it and a slash at its end make no difference");
  assert.equal(named(`${projects}/deep`), join(projects, "deep"));
  assert.equal(named("~/linked"), join(mac.home, "linked"), "named as written, through a link to a folder inside the home folder");
  assert.equal(named("~/Code"), join(mac.home, "Code"), "a folder that holds the heartbeat's folder of tools, as on the owner's Mac");
  // Refused: the home folder instead.
  for (const text of [
    "",
    "\n\n",
    "~/Projects\n~/Other",
    "Projects",
    "./Projects",
    "~someone/Projects",
    "~/Missing",
    "~/a-file.txt",
    ...odd.map((name) => `~/${name}`),
    // Not strictly inside the home folder.
    "~",
    "~/",
    mac.home,
    `${projects}/..`,
    "/",
    "/Users",
    dirname(mac.home),
    root,
    outside,
    "~/out",
    // The data folder, or inside it.
    mac.data,
    join(mac.data, "copies"),
    `${mac.data}/../brega-data`,
    // Fenced off by the guard.
    ...fenced.map((place) => `~/${place}`),
    heartbeat,
    join(heartbeat, "jobs"),
    "~/Code/tools",
    "~/Code/tools/scripts",
  ]) {
    assert.equal(named(text), mac.home, JSON.stringify(text));
  }
  // Too long to be one path, or missing.
  writeFileSync(join(mac.data, WORK_FOLDER_FILE), "~/Projects" + " ".repeat(5000));
  assert.equal(workFolder(mac.data, mac.home), mac.home);
  const empty = stranger(join(root, "empty"));
  assert.equal(workFolder(empty.data, empty.home), empty.home);
  assert.ok(isAbsolute(workFolder(empty.data, empty.home)));

  // A heartbeat in its default home, ~/.heartbeat: it is fenced off, and the home folder that holds it isn't.
  const plain = stranger(join(root, "plain"));
  mkdirSync(join(plain.home, ".heartbeat", "jobs"), { recursive: true });
  mkdirSync(join(plain.home, "Projects"));
  writeFileSync(join(plain.data, WORK_FOLDER_FILE), "~/.heartbeat/jobs");
  assert.equal(workFolder(plain.data, plain.home), plain.home);
  writeFileSync(join(plain.data, WORK_FOLDER_FILE), "~/Projects");
  assert.equal(workFolder(plain.data, plain.home), join(plain.home, "Projects"));
});

test("the work-folder file is read only when it is a plain file: a pipe, a device or a folder counts as no file, and nothing waits on it", (t) => {
  const mac = stranger(scratchFolder(t));
  mkdirSync(join(mac.home, "Projects"));
  const file = join(mac.data, WORK_FOLDER_FILE);
  // In a program of its own, stopped after 10 seconds, so a read that waits fails here instead of holding up every check.
  const found = () => {
    const code = `import { workFolder } from ${JSON.stringify(pathToFileURL(join(import.meta.dirname, "..", "src", "launch", "setup.ts")).href)};\nprocess.stdout.write(workFolder(${JSON.stringify(mac.data)}, ${JSON.stringify(mac.home)}));`;
    const ran = spawnSync(process.execPath, ["--input-type=module", "-e", code], { encoding: "utf8", timeout: 10_000 });
    assert.equal(ran.status, 0, ran.stderr || `stopped by ${ran.signal}`);
    return ran.stdout;
  };
  writeFileSync(file, "~/Projects\n");
  assert.equal(found(), join(mac.home, "Projects"), "a plain file is read");
  rmSync(file);
  execFileSync("/usr/bin/mkfifo", [file]);
  assert.equal(found(), mac.home, "a pipe");
  rmSync(file);
  symlinkSync("/dev/zero", file);
  assert.equal(found(), mac.home, "a device, through a link");
  rmSync(file);
  mkdirSync(file);
  assert.equal(found(), mac.home, "a folder");
});

test("Claude Code is looked for where its installers put it, the places before Batch 14 first, and Rex where it was", () => {
  const home = "/Users/someone";
  assert.deepEqual(claudePlaces(home).slice(0, 3), [`${home}/.local/bin/claude`, "/opt/homebrew/bin/claude", "/usr/local/bin/claude"], "first, as before: the one found then is found now");
  assert.deepEqual(claudePlaces(home).slice(3), [`${home}/.claude/local/claude`]);
  assert.deepEqual(rexPlaces(home), [
    `${home}/Library/Application Support/com.superlogical.rex/RexServer/Versions/Current/Rex Server.app/Contents/MacOS/rex`,
    "/opt/homebrew/bin/rex",
    "/usr/local/bin/rex",
  ]);
});

test("Start needs Claude Code and Rex, each found missing on its own, with where to get each; nothing when both are there", (t) => {
  const root = scratchFolder(t);
  const present = join(root, "present");
  writeFileSync(present, "#!/bin/sh\n");
  chmodSync(present, 0o755);
  const missing = join(root, "missing");
  const needs = (claude: string, rex: string) => startNeeds({ ...process.env, TASKS_CLAUDE: claude, TASKS_REX: rex });
  assert.deepEqual(needs(missing, missing), { claude: true, rex: true });
  assert.deepEqual(needs(missing, present), { claude: true, rex: false });
  assert.deepEqual(needs(present, missing), { claude: false, rex: true });
  assert.deepEqual(needs(present, present), { claude: false, rex: false });
  assert.equal(CLAUDE_URL, "https://code.claude.com/docs");
  assert.equal(REX_URL, "https://www.superlogical.com/rex");
  // A test that set no stand-in can't tell, and greys nothing.
  const bare = { ...process.env };
  delete bare.TASKS_CLAUDE;
  delete bare.TASKS_REX;
  assert.deepEqual(startNeeds(bare), { claude: false, rex: false });
});
