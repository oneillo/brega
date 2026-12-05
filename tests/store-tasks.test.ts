// What the store accepts and refuses for a task's parts, the order of a
// task's life (open, in progress, done, dropped, back), the trail's words,
// and how lists and search find tasks.
import test from "node:test";
import assert from "node:assert/strict";
import { APP_NAME } from "../src/name.ts";
import { StoreError, type ErrorCode } from "../src/store/index.ts";
import { app, cli, MINUTE, ownSession, scratchStore, window } from "./helpers/store-setup.ts";

const refused = (code: ErrorCode, message?: RegExp) => (e: unknown) =>
  e instanceof StoreError && e.code === code && (message === undefined || message.test(e.message));

test("IDs count up and are never reused, even after a task is dropped", (t) => {
  const { store } = scratchStore(t);
  const ids = [1, 2, 3].map((n) => store.addTask(window, { title: `Task ${n}` }).ref);
  assert.deepEqual(ids, ["T-1", "T-2", "T-3"]);
  store.dropTask(window, 3);
  assert.equal(store.addTask(window, { title: "Next" }).ref, "T-4");
});

test("a title is one trimmed line of 1 to 500 characters", (t) => {
  const { store } = scratchStore(t);
  assert.equal(store.addTask(window, { title: "  Call\nAna\r\nabout it  " }).title, "Call Ana about it");
  assert.equal(store.addTask(window, { title: "x".repeat(500) }).title.length, 500);
  assert.equal(store.addTask(window, { title: "🙂".repeat(500) }).title, "🙂".repeat(500));
  assert.throws(() => store.addTask(window, { title: "   \n " }), refused("invalid", /needs a title/));
  assert.throws(() => store.addTask(window, { title: "x".repeat(501) }), refused("invalid", /at most 500/));
  assert.throws(() => store.addTask(window, { title: 42 as unknown as string }), refused("invalid", /must be text/));
  assert.throws(() => store.addTask(window, {} as never), refused("invalid", /needs a title/));
  assert.throws(() => store.updateTask(window, 1, { title: "" }), refused("invalid", /needs a title/));
});

test("notes go up to 100,000 characters; trail lines and notes on finishing up to 10,000", (t) => {
  const { store } = scratchStore(t);
  const task = store.addTask(window, { title: "Long one", notes: "n".repeat(100_000) });
  assert.equal(task.notes.length, 100_000);
  assert.throws(() => store.addTask(window, { title: "Too long", notes: "n".repeat(100_001) }), refused("invalid", /100,000/));
  assert.equal(store.addTrailLine(window, task.id, "l".repeat(10_000)).text.length, 10_000);
  assert.throws(() => store.addTrailLine(window, task.id, "l".repeat(10_001)), refused("invalid", /10,000/));
  assert.throws(() => store.addTrailLine(window, task.id, "  "), refused("invalid", /can't be empty/));
  assert.throws(() => store.finishTask(window, task.id, "l".repeat(10_001)), refused("invalid", /10,000/));
  assert.throws(() => store.handBack(window, task.id, " "), refused("invalid", /reason can't be empty/));
});

test("control characters (escape codes and the like) are refused in every text; tabs, line breaks and right-to-left letters are kept", (t) => {
  const { store } = scratchStore(t);
  const task = store.addTask(ownSession, { title: "Plain" });
  const bad = ["\x1b[8mhidden\x1b[0m", "nul\x00", "bell\x07", "del\x7f", "csi\x9b31m", "vt\x0b", "nel\x85"];
  for (const text of bad) {
    const no = refused("invalid", /can't contain control characters/);
    assert.throws(() => store.addTask(ownSession, { title: `A ${text}` }), no, JSON.stringify(text));
    assert.throws(() => store.updateTask(ownSession, task.id, { title: `A ${text}` }), no);
    assert.throws(() => store.updateTask(ownSession, task.id, { notes: `A ${text}` }), no);
    assert.throws(() => store.addTrailLine(ownSession, task.id, `A ${text}`), no);
    assert.throws(() => store.finishTask(ownSession, task.id, `A ${text}`), no);
    assert.throws(() => store.dropTask(ownSession, task.id, `A ${text}`), no);
    assert.throws(() => store.handBack(ownSession, task.id, `A ${text}`), no);
  }
  assert.deepEqual(store.trail(window, task.id).map((l) => l.kind), ["made"], "nothing was written");

  // Tabs and line breaks are fine (a Windows line break becomes a plain one), and so is text that runs right to left.
  // The controls that turn text around are taken out (security review W-3): the next test.
  const changed = store.updateTask(ownSession, task.id, { title: "Pay\tthe \u05e9\u05dc\u05d5\u05dd bill", notes: "One\r\nTwo\rThree\n\tFour" });
  assert.equal(changed.title, "Pay\tthe \u05e9\u05dc\u05d5\u05dd bill");
  assert.equal(changed.notes, "One\nTwo\nThree\n\tFour");
  assert.equal(store.addTrailLine(ownSession, task.id, "Line one\r\nLine two").text, "Line one\nLine two");

  // Unicode's line and paragraph separators are breaks too: plain ones in notes and on the trail, spaces in a title (security retest R-5).
  const [ls, ps] = [String.fromCodePoint(0x2028), String.fromCodePoint(0x2029)];
  const separated = store.updateTask(ownSession, task.id, { title: `Pay${ls}the${ps}bill`, notes: `One${ls}Two${ps}Three` });
  assert.equal(separated.title, "Pay the bill");
  assert.equal(separated.notes, "One\nTwo\nThree");
  assert.equal(store.addTrailLine(ownSession, task.id, `Line one${ls}Line two${ps}Line three`).text, "Line one\nLine two\nLine three");
  store.handBack(ownSession, task.id, `Stuck${ls}here.`);
  assert.equal(store.trail(window, task.id).at(-1)!.text, "Handed back to you: Stuck\nhere.");
});

test("characters that draw nothing or turn text around are taken out of every text, so a paste still goes in; the joiners emoji need stay", (t) => {
  const { store } = scratchStore(t);
  const ch = (...codes: number[]) => String.fromCodePoint(...codes);
  // Tag letters, the controls and marks that set which way text runs, the zero-width space, the word joiner and its neighbours, the byte order mark.
  const unseen = [0xe0001, 0xe0020, 0xe0041, 0xe007f, 0x202a, 0x202b, 0x202c, 0x202d, 0x202e, 0x2066, 0x2067, 0x2068, 0x2069, 0x200e, 0x200f, 0x061c, 0x200b, 0x2060, 0x2063, 0x206f, 0xfeff];
  const hidden = ch(...unseen);

  const task = store.addTask(ownSession, { title: `${hidden}Renew${hidden} passports${hidden}`, notes: `Both expire${hidden} in March.` });
  assert.equal(task.title, "Renew passports");
  assert.equal(task.notes, "Both expire in March.");
  for (const code of unseen) {
    assert.equal(store.updateTask(ownSession, task.id, { title: `Pay the plumber ${ch(code)}05` }).title, "Pay the plumber 05", code.toString(16));
  }
  assert.equal(store.addTrailLine(ownSession, task.id, `Checked${hidden} the bank.`).text, "Checked the bank.");
  store.handBack(ownSession, task.id, `No${hidden} access.`);
  store.finishTask(ownSession, task.id, `Paid${hidden}.`);
  store.restoreTask(window, task.id);
  store.dropTask(ownSession, task.id, `Not${hidden} needed.`);
  const said = store.trail(window, task.id).map((l) => l.text);
  for (const words of ["Handed back to you: No access.", "Marked it done: Paid.", "Dropped it: Not needed."]) assert.ok(said.includes(words), words);
  assert.ok(said.every((text) => ![...text].some((c) => unseen.includes(c.codePointAt(0)!))), "nothing on the trail holds one");

  // Text that is nothing but these is empty: no title, no trail line, and a note on finishing that counts as none.
  assert.throws(() => store.addTask(ownSession, { title: hidden }), refused("invalid", /needs a title/));
  const other = store.addTask(ownSession, { title: "Other" });
  assert.throws(() => store.addTrailLine(ownSession, other.id, hidden), refused("invalid", /can't be empty/));
  store.finishTask(ownSession, other.id, ` ${hidden} `);
  assert.equal(store.trail(window, other.id).at(-1)!.text, "Marked it done.");

  // Kept: a family emoji (zero-width joiners), a heart in colour (a variation selector), a flag, and a Persian word with a zero-width non-joiner.
  const kept = `${ch(0x1f469, 0x200d, 0x1f469, 0x200d, 0x1f467)} ${ch(0x2764, 0xfe0f)} ${ch(0x1f1f5, 0x1f1f7)} ${ch(0x0645, 0x06cc, 0x200c, 0x062e, 0x0648, 0x0627, 0x0647, 0x0645)}`;
  assert.equal(store.addTask(ownSession, { title: kept }).title, kept);
  // Also kept: a keycap, a thumbs up with a skin tone, a sign drawn as text, Hindi with a joiner, Korean, Japanese and Arabic.
  const more = [
    ch(0x31, 0xfe0f, 0x20e3),
    ch(0x1f44d, 0x1f3fd),
    ch(0x2764, 0xfe0e),
    ch(0x0915, 0x094d, 0x200d, 0x0937),
    ch(0xd55c, 0xad6d, 0xc5b4),
    ch(0x65e5, 0x672c, 0x8a9e),
    ch(0x0645, 0x0631, 0x062d, 0x0628, 0x0627),
  ].join(" ");
  assert.equal(store.addTask(ownSession, { title: more }).title, more);
  // Taken out with the rest of what Unicode lists as drawing nothing (security retest R-5): a soft hyphen in a pasted word, the selectors that could spell out bytes, a filler.
  assert.equal(store.addTask(ownSession, { title: `Pass${ch(0xad)}ports${ch(0xfe00, 0xe0100, 0xe01ef, 0x3164)}` }).title, "Passports");
  // The flag of England is made with tag letters: it is kept as a plain black flag.
  const england = ch(0x1f3f4, 0xe0067, 0xe0062, 0xe0065, 0xe006e, 0xe0067, 0xe007f);
  assert.equal(store.addTask(ownSession, { title: `Watch ${england} play` }).title, `Watch ${ch(0x1f3f4)} play`);
});

test("Defer until and Due must be real days written YYYY-MM-DD", (t) => {
  const { store } = scratchStore(t);
  const task = store.addTask(window, { title: "Dates", deferUntil: "2028-02-29", due: "2026-12-31" });
  assert.equal(task.deferUntil, "2028-02-29");
  for (const bad of ["2026-02-29", "2026-13-01", "2026-11-31", "2026-1-5", "tomorrow", "2026-11-12T10:00", "0000-01-01"]) {
    assert.throws(() => store.updateTask(window, task.id, { due: bad }), refused("invalid", /Due must be a real day/), bad);
    assert.throws(() => store.updateTask(window, task.id, { deferUntil: bad }), refused("invalid", /Defer until must be a real day/), bad);
  }
  assert.equal(store.updateTask(window, task.id, { deferUntil: null }).deferUntil, null);
});

test("an agent's name is letters, digits, - and _, in who, a suggested agent and a hand-off alike", (t) => {
  const { store } = scratchStore(t);
  const task = store.addTask(window, { title: "Water the plants", who: "trainer" });
  assert.equal(task.who, "trainer");
  for (const bad of [" writer", "writer;rm", "-x", "a".repeat(65), "wri ter"]) {
    assert.throws(() => store.handOff(window, task.id, bad), refused("invalid", /agent's name/), bad);
    assert.throws(() => store.updateTask(window, task.id, { who: bad }), refused("invalid", /agent's name/), bad);
    assert.throws(() => store.updateTask(window, task.id, { suggestedAgent: bad }), refused("invalid", /agent's name/), bad);
    assert.throws(() => store.addTask(window, { title: "x", suggestedAgent: bad }), refused("invalid", /agent's name/), bad);
  }
  assert.equal(store.handOff(window, task.id, "chief-of_staff2").who, "chief-of_staff2");
});

test("no agent is called you, me, none, null or nobody, in any capitals: those would read as you, or as no one", (t) => {
  const { store } = scratchStore(t);
  const task = store.addTask(window, { title: "Pay the plumber" });
  for (const bad of ["you", "You", "YOU", "me", "Me", "none", "None", "null", "NULL", "nobody", "NoBody"]) {
    const no = refused("invalid", new RegExp(`"${bad}" can't be an agent's name: it would read as you, or as no one`));
    assert.throws(() => store.updateTask(ownSession, task.id, { who: bad }), no, bad);
    assert.throws(() => store.updateTask(ownSession, task.id, { suggestedAgent: bad }), no, bad);
    assert.throws(() => store.addTask(ownSession, { title: "x", who: bad }), no, bad);
    assert.throws(() => store.handOff(ownSession, task.id, bad), no, bad);
    assert.throws(() => store.startSession(window, task.id, bad), no, bad);
    assert.throws(() => store.listTasks(ownSession, { who: bad }), no, bad);
  }
  assert.deepEqual(store.trail(window, task.id).map((l) => l.kind), ["made"], "nothing was written");
  // A name that only starts like one is fine.
  assert.equal(store.updateTask(ownSession, task.id, { who: "mentor" }).who, "mentor");
  assert.equal(store.updateTask(ownSession, task.id, { suggestedAgent: "younger" }).suggestedAgent, "younger");

  // A name is checked as the window shows it, dashes and underscores as spaces (security retest R-4), and "the person" reads as you too.
  for (const bad of ["you_", "you-", "You--", "you_-_", "me__", "None-", "the-person", "The_Person", "the--person"]) {
    const no = refused("invalid", new RegExp(`"${bad}" can't be an agent's name: it would read as you, or as no one`));
    assert.throws(() => store.updateTask(ownSession, task.id, { who: bad }), no, bad);
    assert.throws(() => store.handOff(ownSession, task.id, bad), no, bad);
  }
  // Nor the app's own name, which a task would read as the app's.
  const appName = APP_NAME.toLowerCase();
  for (const bad of [appName, APP_NAME, `${APP_NAME.toUpperCase()}_`, `${appName}--`]) {
    const no = refused("invalid", new RegExp(`"${bad}" can't be an agent's name: it would read as the app, ${APP_NAME}\\.`));
    assert.throws(() => store.updateTask(ownSession, task.id, { suggestedAgent: bad }), no, bad);
    assert.throws(() => store.addTask(ownSession, { title: "x", who: bad }), no, bad);
  }
  // Names that only hold one of those words are fine.
  for (const fine of ["you-tube", "me-too", "person", `${appName}-helper`]) assert.equal(store.updateTask(ownSession, task.id, { who: fine }).who, fine);
});

test("only a task's own parts can be set: status, origin or the OK mark are refused", (t) => {
  const { store } = scratchStore(t);
  const task = store.addTask(window, { title: "Plain" });
  for (const field of ["status", "origin", "waitingForOk", "approvedAt", "handoffAt", "id", "toReview", "finishedBy", "position", "project", "when"]) {
    assert.throws(() => store.updateTask(ownSession, task.id, { [field]: null } as never), refused("invalid", new RegExp(`"${field}" can't be set`)));
    assert.throws(() => store.addTask(ownSession, { title: "Sneaky", [field]: null } as never), refused("invalid", new RegExp(`"${field}" can't be set`)));
  }
  assert.throws(() => store.listTasks(window, { everyone: true } as never), refused("invalid", /"everyone" can't be set/));
});

test("the trail names each part an update changed, in one line; an update that changes nothing adds none", (t) => {
  const { store } = scratchStore(t);
  const task = store.addTask(window, { title: "Call Ana", notes: "", due: "2026-12-01", repeat: { every: "day", interval: 1, weekdays: null } });
  // The same rule written another way (interval and weekdays left out) is no change either.
  store.updateTask(window, task.id, { title: "Call Ana", due: "2026-12-01", repeat: { every: "day" } as never });
  assert.equal(store.trail(window, task.id).length, 1);

  store.updateTask(window, task.id, {
    title: "Call Ana about the lease",
    notes: "Ask about the deposit.",
    deferUntil: "2026-11-20",
    due: null,
    repeat: { every: "week", interval: 2, weekdays: ["thu", "mon"] },
    who: "writer",
    suggestedAgent: "writer",
  });
  store.updateTask(window, task.id, { notes: "", deferUntil: "2026-11-21", repeat: { every: "month", interval: 1, weekdays: null }, suggestedAgent: "trainer" });
  store.updateTask(window, task.id, { deferUntil: null, repeat: null, who: null, suggestedAgent: null });
  const lines = store.trail(window, task.id).map((l) => l.text);
  assert.deepEqual(lines.slice(1), [
    'Changed the title from "Call Ana" to "Call Ana about the lease". Added notes. Deferred it until 2026-11-20. Cleared Due. ' +
      "Changed the repeat from every day to every 2 weeks on Mon and Thu. Set Who to Writer. Suggested Writer for it.",
    "Changed Defer until from 2026-11-20 to 2026-11-21. Changed the repeat from every 2 weeks on Mon and Thu to every month. " +
      "Changed the suggested agent from Writer to Trainer. Cleared the notes. They were: Ask about the deposit.",
    "Stopped deferring it. Stopped it repeating. Changed Who from Writer to you. Cleared the suggested agent.",
  ]);
  assert.deepEqual(store.trail(window, task.id).map((l) => l.kind), ["made", "changed", "changed", "changed"]);
});

test("changing or clearing the notes keeps the old notes on the trail, however long they were", (t) => {
  const { store } = scratchStore(t);
  const first = "Ask about the deposit.\nAnd the keys.";
  const second = "x".repeat(100_000);
  const task = store.addTask(ownSession, { title: "Call Ana", notes: first });
  store.updateTask(ownSession, task.id, { notes: second });
  store.updateTask(ownSession, task.id, { notes: "Only this now." });
  store.updateTask(ownSession, task.id, { notes: "" });
  const lines = store.trail(window, task.id).map((l) => l.text);
  assert.equal(lines.length, 4);
  // Every earlier text can be read back, whole, from the trail.
  for (const [i, old] of [first, second, "Only this now."].entries()) {
    assert.equal(lines[i + 1], `${i === 2 ? "Cleared" : "Changed"} the notes. They were: ${old}`);
  }
  assert.equal(store.getTask(window, task.id).notes, "");
});

test("the app says why it acted, on the trail", (t) => {
  const { store } = scratchStore(t);
  const task = store.addTask(app("the next one of T-4"), { title: "Water the plants" });
  assert.equal(store.trail(window, task.id)[0]!.text, "Made this task (the next one of T-4).");
  assert.equal(task.origin.kind, "app");
});

test("finish and drop work from open or in progress; bring back only from done or dropped", (t) => {
  const { store } = scratchStore(t);
  const a = store.addTask(window, { title: "A" });
  assert.throws(() => store.restoreTask(window, a.id), refused("invalid", /nothing to bring back/));
  store.startWork(window, a.id);
  assert.throws(() => store.startWork(window, a.id), refused("invalid", /already in progress/));
  store.finishTask(window, a.id);
  assert.throws(() => store.finishTask(window, a.id), refused("invalid", /already done/));
  assert.throws(() => store.dropTask(window, a.id), refused("invalid", /is done\. Bring it back before dropping it/));
  assert.throws(() => store.startWork(window, a.id), refused("invalid", /Bring it back/));
  assert.throws(() => store.handOff(window, a.id, "writer"), refused("invalid", /Bring it back/));
  store.restoreTask(window, a.id);
  store.dropTask(window, a.id, "Not needed any more.");
  assert.throws(() => store.dropTask(window, a.id), refused("invalid", /already dropped/));
  assert.throws(() => store.finishTask(window, a.id), refused("invalid", /dropped\. Bring it back before marking it done/));
  const back = store.restoreTask(window, a.id);
  assert.equal(back.status, "open");
  assert.equal(back.finishedAt, null);
  assert.deepEqual(store.trail(window, a.id).map((l) => l.text), [
    "Made this task.",
    "Started work on it.",
    "Marked it done.",
    "Brought it back.",
    "Dropped it: Not needed any more.",
    "Brought it back.",
  ]);
});

test("finishing or dropping a task calls off its pending hand-off, so bringing it back doesn't start one", (t) => {
  const { store } = scratchStore(t);
  const task = store.addTask(window, { title: "Draft" });
  store.handOff(window, task.id, "writer");
  assert.equal(store.dropTask(window, task.id).handoffAt, null);
  store.restoreTask(window, task.id);
  assert.deepEqual(store.handoffsDue(cli), []);
});

test("lists show open and in progress tasks, newest first, and filter by status and who", (t) => {
  const { store, clock } = scratchStore(t);
  store.addTask(window, { title: "One" });
  clock.advance(MINUTE);
  store.addTask(window, { title: "Two", who: "writer" });
  store.addTask(window, { title: "Three" });
  store.startWork(window, 3);
  store.finishTask(window, 2);
  const refs = (filter = {}) => store.listTasks(window, filter).map((x) => x.ref);
  assert.deepEqual(refs(), ["T-3", "T-1"]);
  assert.deepEqual(refs({ status: ["in_progress"] }), ["T-3"]);
  assert.deepEqual(refs({ status: ["open", "in_progress", "done", "dropped"] }), ["T-3", "T-2", "T-1"]);
  assert.deepEqual(refs({ status: ["done"], who: "writer" }), ["T-2"]);
  assert.deepEqual(refs({ who: null }), ["T-3", "T-1"]);
  assert.throws(() => store.listTasks(window, { status: ["finished" as "done"] }), refused("invalid", /Status must be/));
  assert.throws(() => store.listTasks(window, { project: "Home" } as never), refused("invalid", /"project" can't be set/));
});

test("search finds each word in the title or notes, in any order, ignoring case, with % and _ taken as they are", (t) => {
  const { store } = scratchStore(t);
  store.addTask(window, { title: "Renew PASSPORTS" });
  store.addTask(window, { title: "Call Ana", notes: "About the passport photos" });
  store.addTask(window, { title: "Save 50% on tickets" });
  store.addTask(window, { title: "Save 500 on tickets" });
  store.addTask(window, { title: "file_name fix" });
  store.addTask(window, { title: "filexname fix" });
  store.addTask(window, { title: "Llamar a Ñeco" });
  const find = (text: string) => store.listTasks(window, { text }).map((x) => x.ref);
  assert.deepEqual(find("passport"), ["T-2", "T-1"]);
  assert.deepEqual(find("50%"), ["T-3"]);
  assert.deepEqual(find("file_name"), ["T-5"]);
  assert.deepEqual(find("ñECO"), ["T-7"]);
  assert.deepEqual(find("tickets 50%"), ["T-3"], "two words, in another order than the title has them");
  assert.deepEqual(find("photos  ANA"), ["T-2"], "one word in the notes, one in the title");
  assert.deepEqual(find("passport tickets"), [], "every word must be found");
  assert.deepEqual(find("  "), ["T-7", "T-6", "T-5", "T-4", "T-3", "T-2", "T-1"]);
});

test("a list in list order is cut after ordering: a past-due task behind 1005 newer ones is still first, 200 unless asked, never more than 1000", (t) => {
  const { store } = scratchStore(t); // The store's day is 2026-11-12.
  store.addTask(cli, { title: "Pay the rent", due: "2026-11-01" });
  for (let n = 1; n <= 1005; n++) store.addTask(cli, { title: `Task ${n}` });
  const listed = (limit?: number) => store.listTasks(window, { order: "list", limit }).map((x) => x.title);
  assert.equal(listed().length, 200);
  assert.equal(listed()[0], "Pay the rent");
  assert.deepEqual(listed(2), ["Pay the rent", "Task 1005"], "then the newest with no day, as the list shows them");
  const most = listed(5000);
  assert.equal(most.length, 1000);
  assert.equal(most[0], "Pay the rent");
  for (const bad of [0, -1, 2.5, "10"]) {
    assert.throws(() => store.listTasks(window, { order: "list", limit: bad as number }), refused("invalid", /whole number/));
    assert.throws(() => store.listTasks(window, { limit: bad as number }), refused("invalid", /whole number/));
  }
});
