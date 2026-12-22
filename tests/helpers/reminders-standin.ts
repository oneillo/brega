// A stand-in for Brega's Reminders helper (src/reminders/types.ts has the
// contract), in a throwaway folder. Nothing here reaches Apple Reminders or
// asks macOS for anything: the bridge is pointed at this program with
// TASKS_REMINDERS_HELPER, and it keeps its lists and reminders in a file.
//
// Like the helper it reads one request (a line of JSON) on its standard input
// and writes one answer on its standard output. Like the helper it:
// - answers "access" without asking, and changes access only on "ask_for_access";
// - refuses everything but "access" and "ask_for_access" unless access is allowed;
// - checks every list against the lists file in its own fixed data folder,
//   given when it is made (the test's throwaway one; none given, no list is
//   reached), never a file the request names: a list the file doesn't name
//   is not_allowed, one the file names that is gone from "Reminders" is
//   list_gone;
// - reads open reminders only, at most the request's limit;
// - changes or deletes a reminder only in the list named, and a reminder that
//   is in another list is not_allowed.
// It writes down each request in calls.jsonl, so a test can see what was
// asked, and that nothing asked for access. It can be told not to answer,
// to answer with words that aren't JSON, or to hang.
//
// Lists and reminders are made up here, in plain words of the tests' own.

import { chmodSync, existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { TestContext } from "node:test";
import type { Access, HelperRequest, Reminder, ReminderList } from "../../src/reminders/types.ts";
import { REMINDER_LISTS_FILE } from "../../src/reminders/types.ts";
import { TEST_ONLY } from "../../src/test-settings.ts";
import { removeQuietly, SCRATCH_PREFIX } from "./scratch.ts";

const NODE = process.execPath;

/** What "Reminders" holds in the stand-in. */
export interface StandInState {
  access: Access;
  /** What macOS's prompt answers when asked, if access is not_determined. */
  askAnswer: Access;
  lists: ReminderList[];
  /** Each list's reminders, by the list's ID. */
  reminders: Record<string, (Reminder & { completed: boolean })[]>;
  /** Counts up for new IDs. */
  n: number;
}

export type StandInMode = "answers" | "no answer" | "garbage" | "hangs";

export interface RemindersStandIn {
  folder: string;
  program: string;
  /** Point the bridge here: { TASKS_REMINDERS_HELPER: program }. */
  env: Record<string, string>;
  /** Every request the program was given, in order. */
  calls(): HelperRequest[];
  state(): StandInState;
  /** Set access now, and what the prompt would answer. */
  setAccess(access: Access, askAnswer?: Access): void;
  /** A list the person made in Reminders. */
  addList(name: string): ReminderList;
  /** The person renamed a list in Reminders. */
  renameList(id: string, name: string): void;
  /** The person deleted a list in Reminders. */
  deleteList(id: string): void;
  /** A reminder the person, someone they share the list with, or anyone else wrote in Reminders. */
  addReminder(listId: string, reminder: Omit<Reminder, "id">, completed?: boolean): Reminder;
  mode(mode: StandInMode): void;
}

const PROGRAM = String.raw`
const fs = require("node:fs");
const path = require("node:path");
const here = __dirname;
const stateFile = path.join(here, "state.json");
const modeFile = path.join(here, "mode");
let input = "";
process.stdin.setEncoding("utf8");
process.stdin.on("data", (c) => (input += c));
process.stdin.on("end", () => {
  const mode = fs.existsSync(modeFile) ? fs.readFileSync(modeFile, "utf8") : "answers";
  let request;
  try {
    request = JSON.parse(input.split("\n")[0]);
  } catch {
    request = { op: "?" };
  }
  fs.appendFileSync(path.join(here, "calls.jsonl"), JSON.stringify(request) + "\n");
  if (mode === "hangs") return setInterval(() => {}, 1000);
  if (mode === "no answer") process.exit(1);
  if (mode === "garbage") {
    process.stdout.write("not json\n");
    return;
  }
  const state = JSON.parse(fs.readFileSync(stateFile, "utf8"));
  const save = () => fs.writeFileSync(stateFile, JSON.stringify(state));
  const answer = (a) => process.stdout.write(JSON.stringify(a) + "\n");
  const no = (code, message) => answer({ ok: false, code, message });
  const strip = ({ completed, ...r }) => r;

  if (request.op === "access") return answer({ ok: true, access: state.access });
  if (request.op === "ask_for_access") {
    if (state.access === "not_determined") {
      state.access = state.askAnswer;
      save();
    }
    return answer({ ok: true, access: state.access });
  }
  if (state.access !== "allowed") return no("no_access", "Brega has no access to Reminders.");
  if (request.op === "all_lists") return answer({ ok: true, lists: state.lists });
  if (request.op === "make_list") {
    if (typeof request.name !== "string" || request.name.trim() === "") return no("bad_input", "A list needs a name.");
    const list = { id: "list-" + ++state.n, name: request.name };
    state.lists.push(list);
    state.reminders[list.id] = [];
    save();
    return answer({ ok: true, list });
  }
  if (!["add", "read", "change", "remove"].includes(request.op)) return no("bad_input", "Not a request the helper knows.");

  // The fence: only a list the lists file in its own fixed data folder names.
  // Whatever file the request names is ignored, as the helper ignores it.
  let chosen = {};
  try {
    if (DATA_FOLDER) chosen = JSON.parse(fs.readFileSync(path.join(DATA_FOLDER, LISTS_FILE), "utf8"));
  } catch {}
  const allowed = [chosen && chosen.personal && chosen.personal.id, chosen && chosen.shared && chosen.shared.id].filter((id) => typeof id === "string" && id !== "");
  if (typeof request.list !== "string" || !allowed.includes(request.list)) return no("not_allowed", "That list isn't one Brega's Settings names.");
  if (!state.lists.some((l) => l.id === request.list)) return no("list_gone", "That list is no longer in Reminders.");
  const items = (state.reminders[request.list] ||= []);

  if (request.op === "read") {
    const limit = Number.isInteger(request.limit) && request.limit > 0 ? request.limit : 0;
    return answer({ ok: true, reminders: items.filter((r) => !r.completed).slice(0, limit).map(strip) });
  }
  if (request.op === "add") {
    const r = request.reminder || {};
    if (typeof r.title !== "string" || r.title === "") return no("bad_input", "A reminder needs a title.");
    if (r.time && !r.day) return no("bad_input", "A time needs a day.");
    const made = { id: "rem-" + ++state.n, title: r.title, note: r.note ?? null, day: r.day ?? null, time: r.time ?? null, completed: false };
    items.push(made);
    save();
    return answer({ ok: true, reminder: strip(made) });
  }
  const found = items.find((r) => r.id === request.id);
  if (!found) {
    const elsewhere = Object.values(state.reminders).some((list) => list.some((r) => r.id === request.id));
    return elsewhere ? no("not_allowed", "That reminder isn't in that list.") : no("not_found", "No such reminder in that list.");
  }
  if (request.op === "remove") {
    state.reminders[request.list] = items.filter((r) => r !== found);
    save();
    return answer({ ok: true });
  }
  const c = request.change || {};
  const next = { ...found };
  for (const k of ["title", "note", "day", "time"]) if (k in c) next[k] = c[k];
  if (typeof next.title !== "string" || next.title === "") return no("bad_input", "A reminder needs a title.");
  if (next.time && !next.day) return no("bad_input", "A time needs a day.");
  Object.assign(found, next);
  save();
  return answer({ ok: true, reminder: strip(found) });
});
`;

/**
 * A Reminders helper stand-in for one test, removed after it. It starts with
 * two lists of its own, access never asked, and a prompt that would allow.
 * `dataFolder` is its fixed data folder, as Brega's is the helper's: the only
 * place it reads the lists file from. Without it, no list is reached.
 */
export function remindersStandIn(t: TestContext, start: { access?: Access; askAnswer?: Access; lists?: string[]; dataFolder?: string } = {}): RemindersStandIn {
  const folder = mkdtempSync(join(tmpdir(), SCRATCH_PREFIX));
  const at = (name: string) => join(folder, name);
  const program = at("reminders-helper");
  const fixed = `const DATA_FOLDER = ${JSON.stringify(start.dataFolder ?? null)};\nconst LISTS_FILE = ${JSON.stringify(REMINDER_LISTS_FILE)};\n`;
  writeFileSync(program, `#!${NODE}\n${fixed}${PROGRAM}`);
  chmodSync(program, 0o755);
  const names = start.lists ?? ["Errands", "Family"];
  const state: StandInState = {
    access: start.access ?? "not_determined",
    askAnswer: start.askAnswer ?? "allowed",
    lists: names.map((name, i) => ({ id: `list-${i + 1}`, name })),
    reminders: Object.fromEntries(names.map((_, i) => [`list-${i + 1}`, []])),
    n: names.length,
  };
  writeFileSync(at("state.json"), JSON.stringify(state));
  t.after(() => removeQuietly(folder));

  const read = (): StandInState => JSON.parse(readFileSync(at("state.json"), "utf8"));
  const write = (s: StandInState) => writeFileSync(at("state.json"), JSON.stringify(s));
  const change = (f: (s: StandInState) => void) => {
    const s = read();
    f(s);
    write(s);
  };

  return {
    folder,
    program,
    env: { [TEST_ONLY.remindersHelper]: program },
    calls: () =>
      existsSync(at("calls.jsonl"))
        ? readFileSync(at("calls.jsonl"), "utf8")
            .split("\n")
            .filter(Boolean)
            .map((l) => JSON.parse(l) as HelperRequest)
        : [],
    state: read,
    setAccess: (access, askAnswer) =>
      change((s) => {
        s.access = access;
        if (askAnswer) s.askAnswer = askAnswer;
      }),
    addList: (name) => {
      let list: ReminderList = { id: "", name };
      change((s) => {
        list = { id: `list-${++s.n}`, name };
        s.lists.push(list);
        s.reminders[list.id] = [];
      });
      return list;
    },
    renameList: (id, name) =>
      change((s) => {
        for (const l of s.lists) if (l.id === id) l.name = name;
      }),
    deleteList: (id) =>
      change((s) => {
        s.lists = s.lists.filter((l) => l.id !== id);
        delete s.reminders[id];
      }),
    addReminder: (listId, reminder, completed = false) => {
      let made: Reminder = { id: "", ...reminder };
      change((s) => {
        made = { id: `rem-${++s.n}`, ...reminder };
        (s.reminders[listId] ||= []).push({ ...made, completed });
      });
      return made;
    },
    mode: (mode) => writeFileSync(at("mode"), mode),
  };
}
