// Batch 19, item 2: where sessions work, chosen only by the person, in
// Settings. These tests call the main process's part whole (src/main/work-folder.ts),
// with a stand-in for the Mac's folder picker, on made-up homes in throwaway
// folders. The window itself is tried in settings-window.test.ts.
// - A folder picked is kept only if the one judge (judgeWorkFolder) accepts
//   it, through a new file then a rename; refused or not saved, the file is
//   left byte for byte as it was, and the refusal says why in plain words.
// - The answers read only who called: anything sent with a call is ignored,
//   and a call from any other page is refused before the picker opens.
// - The guard is unchanged: a folder chosen gives a session nobody watches
//   exactly the places a hand-written file naming it gives.
// - No connector tool and no command or option of `tasks` was added.
import test, { type TestContext } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readdirSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { COMMAND } from "../src/name.ts";
import { parseCommand } from "../src/cli/args.ts";
import { helpText } from "../src/cli/run.ts";
import { toolList } from "../src/connector/tools.ts";
import { FORMER_FOLDERS_FILE, INSIDE, unwatchedSettings } from "../src/launch/guard.ts";
import { judgeWorkFolder, launchSetup, namedWorkFolder, WORK_FOLDER_FILE } from "../src/launch/setup.ts";
import { chooseWorkFolder, settingsAnswers, shownFolder, type Picker } from "../src/main/work-folder.ts";
import { NOT_SAVED, refusalWords } from "../src/window/settings.ts";
import { scratchFolder } from "./helpers/scratch.ts";
import { stranger } from "./stranger-macs.ts";

/** A made-up home with a data folder in it, a folder to work in, and the places a work folder may not be. */
function madeUp(t: TestContext) {
  const root = scratchFolder(t);
  const mac = stranger(root);
  const desk = join(mac.home, "desk");
  const old = join(mac.home, "Library", "Application Support", "the-first-id");
  for (const folder of [desk, join(desk, "inner"), old, join(mac.home, ".ssh"), join(mac.home, ".claude", "agents"), join(mac.data, "copies")]) mkdirSync(folder, { recursive: true });
  // Outside the home folder, and a link in the home folder that leads there.
  const outside = join(root, "elsewhere");
  mkdirSync(outside);
  symlinkSync(outside, join(mac.home, "way-out"));
  writeFileSync(join(mac.data, FORMER_FOLDERS_FILE), `${old}\n`);
  return { ...mac, root, desk, old, outside, places: { data: mac.data, home: mac.home } };
}

/** A picker that gives `folder` (null: cancelled), and counts how often it was opened. */
function picker(folder: string | null): Picker & { opened: number } {
  const pick = Object.assign(async () => {
    pick.opened++;
    return folder;
  }, { opened: 0 });
  return pick;
}

const fileOf = (data: string) => join(data, WORK_FOLDER_FILE);
const bytes = (data: string) => (existsSync(fileOf(data)) ? readFileSync(fileOf(data), "utf8") : null);
/** Nothing but what was there: no temporary file left beside the work-folder file. */
const leftOver = (data: string) => readdirSync(data).filter((f) => f.startsWith(`.${WORK_FOLDER_FILE}`));

test("a folder picked inside the home folder is kept as ~/..., shown as the person reads it, and read back by every start", async (t) => {
  const h = madeUp(t);
  const choice = await chooseWorkFolder(h.places, picker(h.desk));
  assert.deepEqual(choice, { outcome: "chosen", message: null, folder: "~/desk" });
  assert.equal(bytes(h.data), "~/desk\n");
  assert.deepEqual(leftOver(h.data), []);
  assert.equal(namedWorkFolder(h.data, h.home), h.desk);
  // Chosen again over the first: the file holds the new one, whole.
  await chooseWorkFolder(h.places, picker(join(h.desk, "inner")));
  assert.equal(bytes(h.data), "~/desk/inner\n");
  assert.equal(shownFolder(h.home, h.home), "~");
});

test("each place a work folder may not be is refused with why, and the file is left byte for byte as it was", async (t) => {
  const h = madeUp(t);
  // A file written by hand, with its own spacing: kept exactly.
  writeFileSync(fileOf(h.data), "  ~/desk\n\n");
  const cases: [string, string, Parameters<typeof refusalWords>[0]][] = [
    ["the home folder", h.home, "home"],
    ["the data folder", h.data, "data"],
    ["a folder inside the data folder", join(h.data, "copies"), "data"],
    ["the folder the tasks moved out of", h.old, "former"],
    ["a place kept from agents (~/.ssh)", join(h.home, ".ssh"), "fenced"],
    ["a place kept from agents (~/.claude)", join(h.home, ".claude", "agents"), "fenced"],
    ["a folder outside the home folder", h.outside, "outside-home"],
    ["the top of the disk", "/", "outside-home"],
    ["a link out of the home folder", join(h.home, "way-out"), "outside-home"],
    ["a folder that isn't there", join(h.home, "gone"), "missing"],
  ];
  for (const [what, folder, why] of cases) {
    const choice = await chooseWorkFolder(h.places, picker(folder));
    assert.equal(choice.outcome, "refused", what);
    assert.equal(choice.message, refusalWords(why, shownFolder(folder, h.home)), what);
    assert.equal(choice.folder, "~/desk", `${what}: the folder shown is still the one the file names`);
    assert.equal(bytes(h.data), "  ~/desk\n\n", `${what}: the file as it was`);
    assert.deepEqual(leftOver(h.data), [], what);
  }
  // A name the guard can't name exactly.
  const odd = join(h.home, "notes [old]");
  mkdirSync(odd);
  assert.equal((await chooseWorkFolder(h.places, picker(odd))).message, refusalWords("characters", shownFolder(odd, h.home)));
  const spaced = join(h.home, "desk ");
  mkdirSync(spaced);
  assert.equal((await chooseWorkFolder(h.places, picker(spaced))).message, refusalWords("characters", shownFolder(spaced, h.home)), "a space at the end would be lost when the file is read");
  assert.equal(bytes(h.data), "  ~/desk\n\n");
});

test("with no file, a refusal leaves no file, and cancelling the picker changes nothing", async (t) => {
  const h = madeUp(t);
  assert.equal((await chooseWorkFolder(h.places, picker(h.home))).outcome, "refused");
  assert.equal(bytes(h.data), null);
  assert.deepEqual(await chooseWorkFolder(h.places, picker(null)), { outcome: "cancelled", message: null, folder: null });
  assert.equal(bytes(h.data), null);
  writeFileSync(fileOf(h.data), "~/desk\n");
  assert.deepEqual(await chooseWorkFolder(h.places, picker(null)), { outcome: "cancelled", message: null, folder: "~/desk" });
  assert.equal(bytes(h.data), "~/desk\n");
});

test("a file that can't be replaced is refused as not saved, and nothing is left behind", async (t) => {
  const h = madeUp(t);
  // A folder where the file should be: the rename can't go over it.
  mkdirSync(join(fileOf(h.data), "inside"), { recursive: true });
  const choice = await chooseWorkFolder(h.places, picker(h.desk));
  assert.equal(choice.outcome, "refused");
  assert.equal(choice.message, NOT_SAVED);
  assert.deepEqual(readdirSync(fileOf(h.data)), ["inside"]);
  assert.deepEqual(leftOver(h.data), []);
});

test("the answers read only who called: anything passed is ignored, and another page is refused before the picker opens", async (t) => {
  const h = madeUp(t);
  const ours = { senderFrame: { url: "file:///settings.html" } };
  const pick = picker(h.desk);
  const answers = settingsAnswers((caller) => caller.senderFrame?.url === "file:///settings.html", () => h.places, pick);
  // Whatever comes with the call, as if a page sent it: only the picker's folder counts.
  const sent = answers.chooseWorkFolder as (...args: unknown[]) => ReturnType<typeof answers.chooseWorkFolder>;
  assert.deepEqual(await sent(ours, h.outside, "~/.ssh", { folder: h.data }), { outcome: "chosen", message: null, folder: "~/desk" });
  assert.equal(pick.opened, 1);
  assert.equal(bytes(h.data), "~/desk\n");
  const read = answers.workFolder as (...args: unknown[]) => ReturnType<typeof answers.workFolder>;
  assert.deepEqual(read(ours, h.outside), { folder: "~/desk" });

  for (const caller of [{ senderFrame: { url: "file:///index.html" } }, { senderFrame: null }, {}]) {
    await assert.rejects(answers.chooseWorkFolder(caller), /Settings/);
    assert.throws(() => answers.workFolder(caller), /Settings/);
  }
  assert.equal(pick.opened, 1, "the picker never opened for another page");
  assert.equal(bytes(h.data), "~/desk\n");
});

test("one picker at a time: Choose again while it is open changes nothing", async (t) => {
  const h = madeUp(t);
  let answer: (folder: string | null) => void = () => undefined;
  let opened = 0;
  const slow: Picker = () => {
    opened++;
    return new Promise((resolve) => (answer = resolve));
  };
  const answers = settingsAnswers(() => true, () => h.places, slow);
  const first = answers.chooseWorkFolder({});
  assert.deepEqual(await answers.chooseWorkFolder({}), { outcome: "cancelled", message: null, folder: null });
  assert.equal(opened, 1);
  answer(h.desk);
  assert.equal((await first).folder, "~/desk");
});

test("the guard is unchanged: a folder chosen gives a session nobody watches the places a hand-written file gives", async (t) => {
  const h = madeUp(t);
  await chooseWorkFolder(h.places, picker(h.desk));
  const env = { ...process.env, HOME: h.home, TASKS_DATA_DIR: h.data, TASKS_REX: "/stand-in/rex", TASKS_CLAUDE: "/stand-in/claude", TASKS_AGENTS_DIR: "" };
  const found = launchSetup(env);
  assert.equal(found.workFolder, h.desk, "every start, the window's and a hand-off's, reads it through workFolder");
  const chosen = unwatchedSettings(h.data, { work: found.workFolder, home: h.home, heartbeats: [] });
  assert.ok(chosen.sandbox.filesystem.denyWrite.includes(join(h.desk, INSIDE[0]!)), "the guard names the folder chosen");
  for (const folder of [h.data, h.old]) assert.ok(chosen.sandbox.filesystem.denyRead.includes(folder), `${folder} still refused`);

  const byHand = madeUp(t);
  writeFileSync(fileOf(byHand.data), "~/desk\n");
  const written = unwatchedSettings(byHand.data, { work: namedWorkFolder(byHand.data, byHand.home)!, home: byHand.home, heartbeats: [] });
  const swap = (s: unknown) => JSON.parse(JSON.stringify(s).replaceAll(byHand.root, h.root));
  assert.deepEqual(chosen, swap(written));
});

test("the judge is the one namedWorkFolder reads the file with: the same folders pass and fail", (t) => {
  const h = madeUp(t);
  for (const line of ["~/desk", h.desk, `${h.desk}/`, "~/desk/inner", "~", "~/", h.home, h.data, h.old, "~/.ssh", "~/way-out", h.outside, "desk", "~/gone", "~/notes [old]", ""]) {
    writeFileSync(fileOf(h.data), `${line}\n`);
    const judged = judgeWorkFolder(line, h.data, h.home);
    assert.equal(namedWorkFolder(h.data, h.home), "folder" in judged ? judged.folder : null, line);
  }
  assert.equal(judgeWorkFolder(tmpdir(), h.data, h.home).hasOwnProperty("refused"), true);
});

test("no connector tool and no command or option of tasks was added: the lists are as they were", () => {
  const tools = (toolList() as { name: string; inputSchema: { properties: Record<string, unknown> } }[]).map((tool) => `${tool.name}: ${Object.keys(tool.inputSchema.properties).join(",")}`);
  assert.deepEqual(tools, [
    "list_tasks: status,search,deferred,who,limit",
    "read_task: id,trail_before",
    "add_task: title,notes,defer,due,repeat,who,suggested_agent",
    "change_task: id,title,notes,defer,due,repeat,who,suggested_agent",
    "start_work: id",
    "add_trail_line: id,text",
    "finish_task: id,note",
    "drop_task: id,note",
    "hand_off: id,agent,at",
    "hand_back: id,reason",
    // Batch 34: Apple Reminders.
    "add_reminder: list,title,note,day,time",
    "read_reminders: list",
    "change_reminder: reminder_id,title,note,day,time",
    "withdraw_reminder: reminder_id",
    // Batch 36: decisions, the only tools added since.
    "ask_decision: for,question,reason,reason_why,what_waits,options,pick,pick_why,files,task",
    "list_decisions: for",
    "read_decision: id,for",
    "change_decision: id,change,why,question,reason,reason_why,what_waits,options,pick,pick_why,files,for",
    "close_decision: id,how,why,for",
    // Batch 37: the person's answer, recorded by a session they opened.
    "answer_decision: id,option,words",
  ]);
  const commands = helpText()
    .split("\n")
    .filter((line) => line.startsWith(`  ${COMMAND} `))
    .map((line) => line.trim().split(/\s{2,}/)[0]);
  assert.deepEqual(
    commands,
    ["list", "show <task>", "add <title>", "done <task>", "drop <task>", "restore <task>", "handoffs-due", "start-handoffs", "doctor", "help"].map((c) => `${COMMAND} ${c}`),
  );
  const options = helpText()
    .split("\n")
    .filter((line) => /^ {6}--/.test(line))
    .map((line) => line.trim().split(/\s/)[0]);
  assert.deepEqual(options, ["--deferred", "--all", "--search", "--notes", "--defer", "--due", "--repeat", "--suggest", "--note", "--note"]);
  for (const argv of [["work-folder", "~/desk"], ["settings"], ["list", "--work-folder", "~/desk"], ["add", "x", "--folder", "~/desk"]]) {
    assert.throws(() => parseCommand(argv), /isn.t a command|isn.t an option|doesn.t take/i, argv.join(" "));
  }
});

test("only the main process's Settings code writes the file: not the connector, the command line or the store", () => {
  const root = join(import.meta.dirname, "..", "src");
  const files = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(join(dir, e.name)) : e.name.endsWith(".ts") ? [join(dir, e.name)] : []));
  const using = files(root).filter((file) => /WORK_FOLDER_FILE|work-folder\.ts|chooseWorkFolder/.test(readFileSync(file, "utf8")));
  const names = using.map((file) => file.slice(root.length + 1)).sort();
  assert.deepEqual(names, ["launch/setup.ts", "main/settings.ts", "main/work-folder.ts", "preload/settings.ts", "renderer/settings/settings.ts", "window/settings.ts"]);
});
