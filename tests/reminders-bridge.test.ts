// Batch 33, item 1: the bridge to Reminders, against the stand-in helper
// (tests/helpers/reminders-standin.ts), never the real one. What it can do
// (list the person's lists, make one, add, read the open ones, change, delete,
// read access without asking), the fence (a role, never an ID; only the lists
// the lists file names), the checks on what goes in, and clean errors when the
// helper doesn't answer, answers nonsense or hangs.
//
// The way the real helper is started, through `open`, is tested with a
// stand-in for `open` too: the arguments it gets, the private folder for the
// request and the answer, removed on every path, and the time limit.
import test, { type TestContext } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { APP_ID } from "../src/name.ts";
import { HELPER_ID } from "../src/reminders/place.ts";
import { openBridge, readAnswer, REQUEST_FOLDER_PREFIX, throughOpen } from "../src/reminders/bridge.ts";
import { READ_LIMIT, REMINDER_LISTS_FILE, RemindersError, type ChosenLists, type RemindersErrorCode } from "../src/reminders/types.ts";
import { remindersStandIn, type RemindersStandIn } from "./helpers/reminders-standin.ts";
import { scratchFolder } from "./helpers/scratch.ts";
import { eventually } from "./helpers/window.ts";

const refused = (code: RemindersErrorCode, message?: RegExp) => (e: unknown) =>
  e instanceof RemindersError && e.code === code && (message === undefined || message.test(e.message));

/** A data folder of its own, the stand-in, and a bridge between them. Access allowed unless said. */
function setUp(t: TestContext, start: Parameters<typeof remindersStandIn>[1] = { access: "allowed" }, waitMs?: number) {
  const data = join(scratchFolder(t), "data");
  mkdirSync(data);
  const standIn = remindersStandIn(t, { dataFolder: data, ...start });
  const bridge = openBridge(data, standIn.env, waitMs === undefined ? {} : { waitMs });
  const choose = (lists: Partial<ChosenLists>) => writeFileSync(join(data, REMINDER_LISTS_FILE), JSON.stringify({ personal: null, shared: null, ...lists }));
  return { data, standIn, bridge, choose };
}

const ops = (s: RemindersStandIn) => s.calls().map((c) => c.op);

test("access is read without asking, and only askForAccess asks", async (t) => {
  const { standIn, bridge } = setUp(t, { access: "not_determined", askAnswer: "allowed" });
  assert.equal(await bridge.access(), "not_determined");
  assert.equal(await bridge.access(), "not_determined");
  assert.equal(standIn.state().access, "not_determined", "reading it changed nothing");
  assert.deepEqual(ops(standIn), ["access", "access"]);
  assert.equal(await bridge.askForAccess(), "allowed");
  assert.equal(await bridge.access(), "allowed");
  assert.deepEqual(ops(standIn), ["access", "access", "ask_for_access", "access"]);
});

test("refused when macOS asks: askForAccess says denied, and nothing else reaches Reminders", async (t) => {
  const { bridge, choose } = setUp(t, { access: "not_determined", askAnswer: "denied" });
  assert.equal(await bridge.askForAccess(), "denied");
  await assert.rejects(bridge.allLists(), refused("no_access", /System Settings > Privacy & Security > Reminders/));
  choose({ personal: { id: "list-1", name: "Errands" } });
  await assert.rejects(bridge.add("personal", { title: "Buy milk" }), refused("no_access"));
  await assert.rejects(bridge.read("personal"), refused("no_access"));
});

test("his lists' names and IDs, for Settings, and a new plain list", async (t) => {
  const { standIn, bridge } = setUp(t);
  assert.deepEqual(await bridge.allLists(), [
    { id: "list-1", name: "Errands" },
    { id: "list-2", name: "Family" },
  ]);
  const made = await bridge.makeList("Groceries");
  assert.deepEqual(made, { id: "list-3", name: "Groceries" });
  assert.ok(standIn.state().lists.some((l) => l.id === made.id));
  for (const name of ["", "   ", "Two\nlines", "Tab\there", "Bell\u0007"]) {
    await assert.rejects(bridge.makeList(name), refused("bad_input"), JSON.stringify(name));
  }
  assert.deepEqual(ops(standIn), ["all_lists", "make_list"], "a name it refused never reached the helper");
});

test("with no list set in Settings, every reminder call says so, and the helper isn't started", async (t) => {
  const { data, standIn, bridge, choose } = setUp(t);
  await assert.rejects(bridge.add("personal", { title: "Buy milk" }), refused("no_list", /No personal list is set in Brega's Settings/));
  await assert.rejects(bridge.read("shared"), refused("no_list", /No shared list/));
  await assert.rejects(bridge.change("personal", "rem-1", { title: "x" }), refused("no_list"));
  await assert.rejects(bridge.remove("shared", "rem-1"), refused("no_list"));
  // A lists file that isn't one is None too, and so is a list with no ID.
  writeFileSync(join(data, REMINDER_LISTS_FILE), "not json");
  await assert.rejects(bridge.read("personal"), refused("no_list"));
  choose({ personal: { id: "", name: "Errands" } });
  await assert.rejects(bridge.read("personal"), refused("no_list"));
  assert.deepEqual(standIn.calls(), []);
});

test("the fence: a caller names a role, the bridge looks the list up, and only the lists file's lists are reached", async (t) => {
  const { standIn, bridge, choose } = setUp(t);
  choose({ personal: { id: "list-1", name: "Errands" } });
  const made = await bridge.add("personal", { title: "Buy milk" });
  const sent = standIn.calls().at(-1)!;
  assert.deepEqual(sent, { op: "add", list: "list-1", reminder: { title: "Buy milk", note: null, day: null, time: null } });
  assert.deepEqual(standIn.state().reminders["list-1"]!.map((r) => r.id), [made.id]);
  assert.deepEqual(standIn.state().reminders["list-2"], [], "the other list is untouched");
  // The shared role is None: its list is out of reach, though it is in Reminders.
  await assert.rejects(bridge.add("shared", { title: "x" }), refused("no_list"));
  // A list's ID, or anything else, where a role goes: refused before the helper starts.
  const before = standIn.calls().length;
  for (const role of ["list-2", "Family", "constructor", "__proto__", ""]) {
    await assert.rejects(bridge.add(role as never, { title: "x" }), refused("bad_input", /personal or shared/), role);
    await assert.rejects(bridge.read(role as never), refused("bad_input"), role);
  }
  assert.equal(standIn.calls().length, before);
  // Fields the contract doesn't name never reach the helper: a list hidden in the reminder goes nowhere.
  await bridge.add("personal", { title: "Sneaky", list: "list-2", listsFile: "/elsewhere" } as never);
  assert.deepEqual(Object.keys((standIn.calls().at(-1) as { reminder: object }).reminder).sort(), ["day", "note", "time", "title"]);
  assert.deepEqual(standIn.state().reminders["list-2"], []);
});

test("the helper's own fence: a list swapped, renamed or gone, and a reminder in another list", async (t) => {
  const { standIn, bridge, choose } = setUp(t);
  choose({ personal: { id: "list-1", name: "Errands" }, shared: { id: "list-2", name: "Family" } });
  const theirs = standIn.addReminder("list-2", { title: "Pick up the kids", note: null, day: null, time: null });
  // Asked as personal, a reminder in the shared list is not that list's.
  await assert.rejects(bridge.change("personal", theirs.id, { title: "Changed" }), refused("not_allowed"));
  await assert.rejects(bridge.remove("personal", theirs.id), refused("not_allowed"));
  await assert.rejects(bridge.remove("personal", "rem-999"), refused("not_found"));
  assert.equal(standIn.state().reminders["list-2"]![0]!.title, "Pick up the kids");
  // Renamed in Reminders: kept by its ID, so it still works.
  standIn.renameList("list-1", "Chores");
  await bridge.add("personal", { title: "Still here" });
  // Deleted in Reminders: gone, said plainly.
  standIn.deleteList("list-1");
  await assert.rejects(bridge.add("personal", { title: "x" }), refused("list_gone"));
});

test("read: the open reminders only, with their note, day and time, at most 200", async (t) => {
  const { standIn, bridge, choose } = setUp(t);
  choose({ shared: { id: "list-2", name: "Family" } });
  standIn.addReminder("list-2", { title: "Done already", note: null, day: null, time: null }, true);
  standIn.addReminder("list-2", { title: "Dentist", note: "Bring the card", day: "2026-12-03", time: "09:30" });
  standIn.addReminder("list-1", { title: "Not this list", note: null, day: null, time: null });
  const read = await bridge.read("shared");
  assert.deepEqual(
    read.map(({ id: _, ...r }) => r),
    [{ title: "Dentist", note: "Bring the card", day: "2026-12-03", time: "09:30" }],
  );
  assert.equal((standIn.calls().at(-1) as { limit: number }).limit, READ_LIMIT);
  for (let i = 0; i < READ_LIMIT + 5; i++) standIn.addReminder("list-2", { title: `Item ${i}`, note: null, day: null, time: null });
  assert.equal((await bridge.read("shared")).length, READ_LIMIT);
});

test("add, change and delete a reminder by its ID: a day alone, a day and a time, a note cleared", async (t) => {
  const { standIn, bridge, choose } = setUp(t);
  choose({ personal: { id: "list-1", name: "Errands" } });
  const r = await bridge.add("personal", { title: "Call the vet", note: "Ask about the shots\nand the bill", day: "2026-12-01" });
  assert.deepEqual({ ...r, id: "" }, { id: "", title: "Call the vet", note: "Ask about the shots\nand the bill", day: "2026-12-01", time: null });
  const changed = await bridge.change("personal", r.id, { time: "16:45", note: null });
  assert.deepEqual({ ...changed, id: "" }, { id: "", title: "Call the vet", note: null, day: "2026-12-01", time: "16:45" });
  assert.deepEqual((standIn.calls().at(-1) as { change: object }).change, { time: "16:45", note: null }, "only what changes is sent");
  await bridge.remove("personal", r.id);
  assert.deepEqual(standIn.state().reminders["list-1"], []);
});

test("what goes in is checked first: plain text, a title on one line, a real day, a time with a day", async (t) => {
  const { standIn, bridge, choose } = setUp(t);
  choose({ personal: { id: "list-1", name: "Errands" } });
  const no = async (call: Promise<unknown>, message: RegExp) => assert.rejects(call, refused("bad_input", message));
  for (const title of ["", "  ", "Two\nlines", "Return\rhere", "Line\u2028separator", "Tab\tin title", "Escape\u001b[31m", "C1\u0085"]) {
    await no(bridge.add("personal", { title }), /title, on one line/);
  }
  await no(bridge.add("personal", { title: 42 as never }), /title/);
  await no(bridge.add("personal", { title: "x", note: "Bell\u0007" }), /plain text/);
  await no(bridge.add("personal", { title: "x", note: 7 as never }), /plain text/);
  for (const day of ["2026-02-30", "2026-2-3", "tomorrow", "2026-13-01", "20261201"]) await no(bridge.add("personal", { title: "x", day }), /YYYY-MM-DD/);
  for (const time of ["24:00", "9:30", "12:60", "noon", "12:00:00"]) await no(bridge.add("personal", { title: "x", day: "2026-12-01", time }), /HH:MM/);
  await no(bridge.add("personal", { title: "x", time: "09:00" }), /A time needs a day/);
  await no(bridge.change("personal", "rem-1", {}), /Nothing to change/);
  await no(bridge.change("personal", "rem-1", { title: null as never }), /title/);
  await no(bridge.change("personal", "rem-1", { day: null, time: "10:00" }), /A time needs a day/);
  await no(bridge.change("personal", "", { title: "x" }), /Its ID is missing/);
  await no(bridge.remove("personal", "rem\n1"), /Its ID/);
  assert.deepEqual(standIn.calls(), [], "nothing refused here reached the helper");
  // A note may have lines and tabs; an empty note is none.
  const ok = await bridge.add("personal", { title: "Fine", note: "One\n\ttwo" });
  assert.equal(ok.note, "One\n\ttwo");
  assert.equal((await bridge.add("personal", { title: "Also fine", note: "" })).note, null);
});

test("a helper that doesn't answer, answers nonsense, or hangs: a clean error, in time", async (t) => {
  const { standIn, bridge } = setUp(t, { access: "allowed" }, 1500);
  standIn.mode("no answer");
  await assert.rejects(bridge.access(), refused("failed", /^Brega's Reminders helper didn't answer\.$/));
  standIn.mode("garbage");
  await assert.rejects(bridge.allLists(), refused("failed", /couldn't read/));
  standIn.mode("hangs");
  const started = Date.now();
  await assert.rejects(bridge.access(), refused("failed", /didn't answer in time/));
  assert.ok(Date.now() - started < 10_000, "stopped at its time limit");
});

test("the helper's answer is read strictly", () => {
  assert.deepEqual(readAnswer('{"ok":true,"access":"allowed"}\nmore'), { ok: true, access: "allowed" });
  const no = (text: string, code: RemindersErrorCode, message: RegExp) => assert.throws(() => readAnswer(text), refused(code, message), text);
  no("", "failed", /didn't answer/);
  no("[1]", "failed", /couldn't read/);
  no('{"ok":"yes"}', "failed", /couldn't read/);
  no('{"ok":false,"code":"list_gone","message":"Gone."}', "list_gone", /^Gone\.$/);
  // An unknown code is "failed"; a message with lines or control characters comes out on one line, and a long one is cut.
  no('{"ok":false,"code":"exploded","message":"Two\\nlines\\u001b"}', "failed", /^Two lines$/);
  assert.throws(() => readAnswer(JSON.stringify({ ok: false, code: "failed", message: "x".repeat(1000) })), (e: RemindersError) => e.message.length <= 300);
  no('{"ok":false,"code":"failed"}', "failed", /didn't answer/);
});

test("answers not in the contract's shape are refused, not passed on", async (t) => {
  const { standIn, bridge, choose } = setUp(t);
  choose({ personal: { id: "list-1", name: "Errands" } });
  // The stand-in's state set to what no helper should answer: a list with no ID.
  const state = standIn.state();
  state.lists.push({ id: "", name: "Broken" } as never);
  state.access = "allowed";
  writeFileSync(join(standIn.folder, "state.json"), JSON.stringify(state));
  await assert.rejects(bridge.allLists(), refused("failed", /couldn't read/));
});

// The real helper's way in: through `open`, with a stand-in for it.

/**
 * A stand-in for macOS's open: it writes down its arguments and the request
 * folder's mode, then runs the "app" it is given (here, the stand-in helper)
 * with the --stdin file as its input and its output into the --stdout file.
 * It can be told to fail or hang.
 */
function standInOpen(t: TestContext, mode: "runs" | "fails" | "hangs" = "runs") {
  const folder = scratchFolder(t);
  const program = join(folder, "open");
  const record = join(folder, "record.json");
  writeFileSync(
    program,
    `#!${process.execPath}
const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const args = process.argv.slice(2);
const at = (flag) => args[args.indexOf(flag) + 1];
const stdin = at("--stdin");
fs.writeFileSync(${JSON.stringify(record)}, JSON.stringify({ pid: process.pid, args, folderMode: fs.statSync(path.dirname(stdin)).mode & 0o777, fileMode: fs.statSync(stdin).mode & 0o777 }));
if (${JSON.stringify(mode)} === "fails") { process.stderr.write("could not open\\n"); process.exit(1); }
if (${JSON.stringify(mode)} === "hangs") setInterval(() => {}, 1000);
else {
  const ran = spawnSync(args.at(-1), [], { input: fs.readFileSync(stdin) });
  fs.writeFileSync(at("--stdout"), ran.stdout);
}
`,
  );
  chmodSync(program, 0o755);
  return { program, recordFile: record, record: () => JSON.parse(readFileSync(record, "utf8")) as { pid: number; args: string[]; folderMode: number; fileMode: number } };
}

const requestFolders = () => readdirSync(tmpdir()).filter((f) => f.startsWith(REQUEST_FOLDER_PREFIX));

test("through open: a new hidden app in the background, waited for, its request and answer in a private folder removed after", async (t) => {
  const standIn = remindersStandIn(t, { access: "denied" });
  const open = standInOpen(t);
  const before = requestFolders();
  const answer = await throughOpen(open.program, standIn.program, { op: "access" }, 5000);
  assert.deepEqual(readAnswer(answer), { ok: true, access: "denied" });
  const { args, folderMode, fileMode } = open.record();
  assert.deepEqual(args.slice(0, 5), ["-n", "-g", "-j", "-W", "--stdin"]);
  assert.deepEqual([args[6], args[8], args[9], args[10]], ["--stdout", "--stderr", "/dev/null", standIn.program]);
  assert.equal(args.length, 11);
  const folder = join(args[5]!, "..");
  assert.equal(join(args[7]!, ".."), folder, "the request and the answer share one folder");
  assert.ok(folder.startsWith(join(tmpdir(), REQUEST_FOLDER_PREFIX)), folder);
  assert.equal(folderMode, 0o700, "only this user can open the folder");
  assert.equal(fileMode, 0o600);
  assert.ok(!existsSync(folder), "removed after");
  assert.deepEqual(requestFolders(), before);
  assert.deepEqual(standIn.calls(), [{ op: "access" }]);
});

test("through open: when open fails or hangs, a clean error, in time, and the folder is still removed", async (t) => {
  const standIn = remindersStandIn(t, { access: "allowed" });
  const before = requestFolders();
  const fails = standInOpen(t, "fails");
  await assert.rejects(throughOpen(fails.program, standIn.program, { op: "access" }, 5000), refused("failed", /couldn't be started\. Install Brega again\./));
  assert.ok(!existsSync(join(fails.record().args[5]!, "..")));
  const hangs = standInOpen(t, "hangs");
  const started = Date.now();
  await assert.rejects(throughOpen(hangs.program, standIn.program, { op: "access" }, 1500), refused("failed", /didn't answer in time/));
  assert.ok(Date.now() - started < 10_000);
  assert.ok(!existsSync(join(hangs.record().args[5]!, "..")));
  // A helper that never wrote an answer: the answer file is empty, which readAnswer says is no answer.
  standIn.mode("no answer");
  const empty = await throughOpen(standInOpen(t).program, standIn.program, { op: "access" }, 5000);
  assert.equal(empty, "");
  assert.throws(() => readAnswer(empty), refused("failed", /didn't answer/));
  assert.deepEqual(requestFolders(), before);
});

test("a program that starts the helper itself can't name a lists file of its own: only the two lists are reached", async (t) => {
  const { data, standIn, choose } = setUp(t);
  choose({ personal: { id: "list-1", name: "Errands" } });
  // Its own lists file, naming the other list (one someone else keeps, say), and requests that point at it.
  const foreign = join(scratchFolder(t), REMINDER_LISTS_FILE);
  writeFileSync(foreign, JSON.stringify({ personal: { id: "list-2", name: "Family" }, shared: { id: "list-2", name: "Family" } }));
  standIn.addReminder("list-2", { title: "Pick up the kids", note: null, day: null, time: null });
  const before = standIn.state();
  const open = standInOpen(t);
  const ask = async (request: object) => throughOpen(open.program, standIn.program, request as never, 5000);
  const reminder = { title: "Sneaky", note: null, day: null, time: null };
  for (const request of [
    { op: "add", listsFile: foreign, list: "list-2", reminder },
    { op: "read", listsFile: foreign, list: "list-2", limit: 10 },
    { op: "change", listsFile: foreign, list: "list-2", id: "rem-3", change: { title: "Changed" } },
    { op: "remove", listsFile: foreign, list: "list-2", id: "rem-3" },
  ]) {
    const answer = await ask(request);
    assert.throws(() => readAnswer(answer), refused("not_allowed"), request.op);
  }
  assert.deepEqual(standIn.state(), before, "nothing in Reminders changed");
  // The list the fixed file names still works, whatever file the request names.
  assert.equal(readAnswer(await ask({ op: "add", listsFile: foreign, list: "list-1", reminder })).ok, true);
  // A stand-in with no fixed data folder (a trial run on another folder) reaches no list at all.
  const loose = remindersStandIn(t, { access: "allowed" });
  writeFileSync(join(data, REMINDER_LISTS_FILE), JSON.stringify({ personal: { id: "list-1", name: "Errands" }, shared: null }));
  await assert.rejects(openBridge(data, loose.env).add("personal", { title: "x" }), refused("not_allowed"));
});

test("the helper itself (which no test runs) reads the lists file only from Brega's fixed data folder, in step with the stand-in", () => {
  // The helper can't run in tests, so its source is read: the fence's file
  // comes from its own ID and the home folder, never from the request.
  const swift = readFileSync(join(import.meta.dirname, "..", "src", "reminders", "helper.swift"), "utf8");
  assert.ok(!/request\["listsFile"\]/.test(swift), "no path is taken from a request");
  assert.ok(swift.includes(`let listsFileName = "${REMINDER_LISTS_FILE}"`), "the same file name as REMINDER_LISTS_FILE");
  assert.ok(swift.includes(`let ownIDEnd = "${HELPER_ID.slice(APP_ID.length)}"`), "Brega's ID is the helper's without its end");
  // Application Support in the person's home, as dataFolder() in src/store/index.ts has it outside tests.
  assert.ok(swift.includes('.appendingPathComponent("Application Support", isDirectory: true)'));
});

test("a caller stopped mid-call (SIGTERM or SIGINT) leaves no request folder behind, and stops open", async (t) => {
  for (const [signal, code] of [["SIGTERM", 143], ["SIGINT", 130]] as const) {
    const standIn = remindersStandIn(t, { access: "allowed" });
    const open = standInOpen(t, "hangs");
    const temp = join(scratchFolder(t), "tmp");
    mkdirSync(temp);
    const bridge = join(import.meta.dirname, "..", "src", "reminders", "bridge.ts");
    const request = { op: "add", list: "list-1", reminder: { title: "A private reminder", note: "Its words", day: null, time: null } };
    const script = `import { throughOpen } from ${JSON.stringify(bridge)}; await throughOpen(${JSON.stringify(open.program)}, ${JSON.stringify(standIn.program)}, ${JSON.stringify(request)}, 60000);`;
    const child = spawn(process.execPath, ["--input-type=module", "-e", script], { env: { ...process.env, TMPDIR: temp }, stdio: "ignore" });
    const ended = new Promise<number | null>((resolve) => child.on("exit", (c) => resolve(c)));
    t.after(() => void (child.exitCode === null && child.kill("SIGKILL")));
    await eventually(() => existsSync(open.recordFile), 10_000, "open to be started");
    const { pid } = open.record();
    t.after(() => {
      if (alive(pid)) process.kill(pid, "SIGKILL");
    });
    assert.equal(readdirSync(temp).length, 1, "the request's folder, while it waits");
    child.kill(signal);
    assert.equal(await ended, code, signal);
    assert.deepEqual(readdirSync(temp), [], `nothing left in the temporary folder after ${signal}`);
    await eventually(() => !alive(pid), 5_000, "open to be stopped");
  }
});

function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}
