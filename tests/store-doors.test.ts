// Approving (src/store/approve.ts), saying you have looked at what an
// agent finished (src/store/review.ts) and answering a decision
// (src/store/decide.ts, Batch 36) are doors only the window may use.
// This walks the imports of everything the command line and the connector
// load, whatever exists when it runs, and fails if any of it can reach
// either door. It also checks that no other file writes an approval, and
// that nothing else clears the review mark but bringing a task back.
import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";

const ROOT = resolve(import.meta.dirname, "..");
const SRC = join(ROOT, "src");
const DOOR = join(SRC, "store", "approve.ts");
const REVIEW_DOOR = join(SRC, "store", "review.ts");
const DECIDE_DOOR = join(SRC, "store", "decide.ts");
const DOORS = [DOOR, REVIEW_DOOR, DECIDE_DOOR];

/** Every .ts file under a folder (none if it isn't there yet). */
function tsFiles(folder: string): string[] {
  if (!existsSync(folder)) return [];
  return readdirSync(folder, { recursive: true, encoding: "utf8" })
    .map((name) => join(folder, name))
    .filter((path) => path.endsWith(".ts") && statSync(path).isFile());
}

/** What a file imports: static, re-exports, side-effect only, dynamic with a fixed name, and require. */
function importsOf(file: string): string[] {
  const text = readFileSync(file, "utf8");
  const found: string[] = [];
  for (const pattern of [
    /\bfrom\s*["']([^"']+)["']/g,
    /\bimport\s*\(?\s*["']([^"']+)["']/g,
    /\brequire\s*\(\s*["']([^"']+)["']\s*\)/g,
  ]) {
    for (const m of text.matchAll(pattern)) found.push(m[1]!);
  }
  return found;
}

/** Every file of this project that `start` loads, directly or not. */
function reach(start: string): Set<string> {
  const seen = new Set<string>();
  const queue = [start];
  while (queue.length > 0) {
    const file = queue.pop()!;
    if (seen.has(file)) continue;
    seen.add(file);
    for (const spec of importsOf(file)) {
      if (!spec.startsWith(".")) continue; // Node's own modules and packages.
      const target = resolve(dirname(file), spec);
      assert.ok(existsSync(target), `${relative(ROOT, file)} imports ${spec}, which isn't there`);
      queue.push(target);
    }
  }
  return seen;
}

test("the walk finds what a file loads", () => {
  for (const door of DOORS) {
    const fromDoor = reach(door);
    assert.ok(fromDoor.has(join(SRC, "store", "db.ts")));
    assert.ok(fromDoor.has(join(SRC, "store", "access.ts")));
  }
  const fromIndex = reach(join(SRC, "store", "index.ts"));
  assert.ok(fromIndex.has(join(SRC, "store", "open.ts")));
  assert.ok(fromIndex.has(join(SRC, "store", "db.ts")));
});

test("nothing the store's own interface loads reaches the approval or review door", () => {
  for (const start of ["index.ts", "actor.ts", "open.ts", "groups.ts"]) {
    for (const door of DOORS) {
      assert.ok(!reach(join(SRC, "store", start)).has(door), `src/store/${start} reaches ${relative(SRC, door)}`);
    }
  }
});

test("nothing the command line or the connector loads reaches the approval or review door", () => {
  const starts = [...tsFiles(join(SRC, "cli")), ...tsFiles(join(SRC, "connector"))];
  const launcher = join(ROOT, "bin", "tasks");
  if (existsSync(launcher)) starts.push(launcher);
  assert.ok(starts.length > 5, "the command line and the connector were found");
  for (const start of starts) {
    for (const door of DOORS) {
      assert.ok(!reach(start).has(door), `${relative(ROOT, start)} can reach ${relative(SRC, door)}`);
    }
  }
});

test("only approve.ts writes an approval", () => {
  for (const file of tsFiles(SRC)) {
    if (file === DOOR) continue;
    assert.doesNotMatch(readFileSync(file, "utf8"), /approved_at\s*=(?!=)/, `${relative(ROOT, file)} writes approved_at`);
  }
  assert.match(readFileSync(DOOR, "utf8"), /approved_at\s*=/);
});

test("only review.ts clears the review mark; elsewhere only finishing sets it, and bringing a task back clears it", () => {
  // Every write of the mark, however it is spelled: an assignment (a column
  // can't be named t.to_review in a SET, and after WHERE, AND, OR, ON or
  // WHEN it is a test, not a write), its name in quotes (a SET built in
  // code), or a column list that names it.
  const writesIn = (text: string): string[] => {
    const lines: string[] = [];
    for (const line of text.split("\n")) {
      for (const m of line.matchAll(/to_review\s*=(?!=)/g)) {
        const before = line.slice(0, m.index);
        if (before.endsWith(".") || /\b(WHERE|AND|OR|ON|WHEN)\s+$/i.test(before)) continue;
        lines.push(line.trim());
      }
      if (/["'`]to_review["'`]/.test(line)) lines.push(line.trim());
    }
    for (const m of text.matchAll(/INSERT\s+INTO\s+\w+\s*\(([^)]*)\)/gi)) {
      if (/\bto_review\b/.test(m[1]!)) lines.push(m[0].replace(/\s+/g, " "));
    }
    return lines;
  };
  // Bringing a task back sets its status and clears its finish with the mark.
  const RESTORE = /SET status = \?, to_review = 0, finished_at = NULL/;
  const FINISH = /status = \?, finished_at = \?/;
  const found: string[] = [];
  for (const file of tsFiles(SRC)) {
    if (file === REVIEW_DOOR) continue;
    for (const line of writesIn(readFileSync(file, "utf8"))) {
      assert.ok(RESTORE.test(line) || FINISH.test(line), `${relative(ROOT, file)} writes the review mark: ${line}`);
      found.push(line);
    }
  }
  assert.equal(found.filter((l) => RESTORE.test(l)).length, 1, "bringing a task back is the one place that clears it");
  assert.equal(found.filter((l) => FINISH.test(l)).length, 1, "finishing or dropping is the one place that sets it");
  assert.ok(writesIn(readFileSync(REVIEW_DOOR, "utf8")).length > 0);
  // The check itself catches each spelling.
  for (const write of ['db.prepare("UPDATE tasks SET to_review = ? WHERE id = ?")', 'set("to_review", 0, "")', "INSERT INTO tasks (title, to_review) VALUES (?, 0)"]) {
    assert.equal(writesIn(write).length, 1, write);
  }
  for (const read of ['where.push("t.to_review = 1")', "UPDATE tasks SET x = 1 WHERE to_review = 1", "toReview: r.to_review === 1,"]) {
    assert.deepEqual(writesIn(read), [], read);
  }
});

// Reminders that wait for the person's OK (Batch 34): approving, dismissing and
// bringing back are approve.ts's doors too, so nothing an agent reaches can
// send one to Reminders or take it out of their sight.
const REMINDER_DOORS = ["waitingReminders", "approveReminder", "dismissReminder", "undoDismissReminder"];

test("the reminder doors are approve.ts's, and the connector's reminder code can't reach them", () => {
  const door = readFileSync(DOOR, "utf8");
  for (const name of REMINDER_DOORS) assert.match(door, new RegExp(`export (async )?function ${name}\\(`), `${name} is in approve.ts`);
  for (const file of tsFiles(SRC)) {
    if (file === DOOR) continue;
    for (const name of REMINDER_DOORS) {
      assert.doesNotMatch(readFileSync(file, "utf8"), new RegExp(`function ${name}\\b`), `${relative(ROOT, file)} has its own ${name}`);
    }
  }
  const reminders = join(SRC, "store", "reminders.ts");
  assert.ok(existsSync(reminders));
  for (const d of DOORS) assert.ok(!reach(reminders).has(d), `src/store/reminders.ts reaches ${relative(SRC, d)}`);
  // The connector does load the agents' doors, and still none of the window's (the test above).
  assert.ok(tsFiles(join(SRC, "connector")).some((file) => reach(file).has(reminders)), "the connector loads src/store/reminders.ts");
});

test("only approve.ts sends a waiting reminder or clears one being sent", () => {
  for (const file of tsFiles(SRC)) {
    if (file === DOOR) continue;
    assert.doesNotMatch(readFileSync(file, "utf8"), /sending_at\s*=(?!=)/, `${relative(ROOT, file)} writes sending_at`);
  }
  assert.match(readFileSync(DOOR, "utf8"), /sending_at\s*=/);
});

// Decisions (Batch 36): the person's answer is decide.ts's alone. The agents'
// doors (decisions.ts) are what the connector loads, and they can't reach it.
const DECIDE_DOORS = ["windowDecisions", "decisionWithTrail", "answerDecision", "undoAnswer"];

test("the answer doors are decide.ts's, and the connector's decision code can't reach them", () => {
  const door = readFileSync(DECIDE_DOOR, "utf8");
  for (const name of DECIDE_DOORS) assert.match(door, new RegExp(`export function ${name}\\(`), `${name} is in decide.ts`);
  for (const file of tsFiles(SRC)) {
    if (file === DECIDE_DOOR) continue;
    for (const name of DECIDE_DOORS) {
      assert.doesNotMatch(readFileSync(file, "utf8"), new RegExp(`function ${name}\\b`), `${relative(ROOT, file)} has its own ${name}`);
    }
  }
  const agents = join(SRC, "store", "decisions.ts");
  for (const d of DOORS) assert.ok(!reach(agents).has(d), `src/store/decisions.ts reaches ${relative(SRC, d)}`);
  assert.ok(tsFiles(join(SRC, "connector")).some((file) => reach(file).has(agents)), "the connector loads src/store/decisions.ts");
});

// Batch 37: the person's answer through a session they opened is
// answer-session.ts's. The connector reaches it; the command line and the
// window don't, and it doesn't reach decide.ts.
const SESSION_DOOR = join(SRC, "store", "answer-session.ts");

test("the session's answer door is reached by the connector only, and doesn't reach the window's", () => {
  assert.ok(!reach(SESSION_DOOR).has(DECIDE_DOOR), "answer-session.ts reaches decide.ts");
  assert.ok(tsFiles(join(SRC, "connector")).some((file) => reach(file).has(SESSION_DOOR)), "the connector loads answer-session.ts");
  for (const area of ["cli", "main", "renderer", "window"]) {
    for (const file of tsFiles(join(SRC, area))) assert.ok(!reach(file).has(SESSION_DOOR), `${relative(SRC, file)} reaches answer-session.ts`);
  }
});

test("only decide.ts, and answer-session.ts for an answer through a session, write an answer", () => {
  for (const file of tsFiles(SRC)) {
    if (file === DECIDE_DOOR || file === SESSION_DOOR) continue;
    const text = readFileSync(file, "utf8");
    // A write sets a column to a value ("answer_at = ?"); the layout's rules only test one ("answer_by_kind = 'you'").
    assert.doesNotMatch(text, /answer_(option|words|at|by_kind|by_via)\s*=\s*(\?|NULL)/, `${relative(ROOT, file)} writes an answer`);
    assert.doesNotMatch(text, /state\s*=\s*'answered'/, `${relative(ROOT, file)} marks a decision answered`);
  }
  assert.match(readFileSync(DECIDE_DOOR, "utf8"), /answer_option = \?/);
});
