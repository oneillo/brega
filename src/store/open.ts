// The store behind the Store interface (index.ts). Every call checks the
// caller with access.ts, every change is one short transaction that waits
// its turn, and every change adds a trail line in plain words.

import { createHash, randomBytes } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import { byOf, inScope, makesWaitingTasks, marksForReview, startsAttended, unwatched, type Action } from "./access.ts";
import { makeDailyCopy, DEFAULT_KEEP } from "./copies.ts";
import {
  addTrail,
  checkAccess,
  DEFAULT_BUSY_TIMEOUT_MS,
  immediate,
  openDatabase,
  readTask,
  TASK_SELECT,
  taskFromRow,
  trailFromRow,
  waitingTurn,
  sweepReminders,
  weekdaysColumn,
  withinRunLimit,
} from "./db.ts";
import { addDays, inListOrder, inReview, repeatWords, REVIEW_DAYS, today } from "./groups.ts";
import * as input from "./inputs.ts";
import type { OpenOptions, Store } from "./index.ts";
import { nextDays, nextUndoneWords, shortDay } from "./repeat.ts";
import {
  STATUSES,
  StoreError,
  taskRef,
  type Actor,
  type By,
  type Day,
  type Moment,
  type NewTask,
  type RepeatRule,
  type SessionFilter,
  type SessionRecord,
  type Status,
  type Task,
  type TaskChanges,
  type TaskFilter,
  type TaskId,
  type TrailEntry,
  type TrailKind,
} from "./types.ts";

const NEW_TASK_FIELDS = ["title", "notes", "deferUntil", "due", "repeat", "who", "suggestedAgent"] as const;
const CHANGE_FIELDS = NEW_TASK_FIELDS;
const FILTER_FIELDS = ["status", "text", "who", "deferred", "order", "review", "waiting", "limit"] as const;

/**
 * The trail's kinds that say who has a task and what happens to it next
 * (src/renderer/start/state.ts reads the same news in a task's details): the
 * latest of them, or a change the person made since, decides whether a task an agent
 * handed back still waits for the person (store.handedBack).
 */
const HANDED_BACK_ENDS: readonly TrailKind[] = ["handed_back", "handed_off", "session_started", "in_progress", "done", "dropped", "restored"];

/**
 * How many times a hand-off is started before it goes back to the person.
 * One rule in three places: handoffsDue, the start's own check, and a
 * session that ends unfinished. The words there say "once more" and "for
 * the second time", so they change with it.
 */
const HANDOFF_TRIES = 2;

/** A new task goes to the top of its day: before every task there is. */
export const TOP = "(SELECT coalesce(min(position), 0) - 1 FROM tasks)";

/** The first moment of a day on the Mac, as the store writes moments. */
function startOf(day: string): Moment {
  const [y, m, d] = day.split("-").map(Number) as [number, number, number];
  const start = new Date(0);
  start.setFullYear(y, m - 1, d);
  start.setHours(0, 0, 0, 0);
  return start.toISOString();
}

/** Whether two repeat rules (already checked) say the same thing. */
const sameRepeat = (a: RepeatRule | null, b: RepeatRule | null) => JSON.stringify(a) === JSON.stringify(b);

/** A repeat in words for the trail. */
const repeatSaid = (rule: RepeatRule | null) => (rule === null ? "no repeat" : repeatWords(rule));

/** Only the hash of a session's token is kept. */
export const hashToken = (token: string) => createHash("sha256").update(token).digest("hex");

const invalid = (message: string) => new StoreError("invalid", message);

const sessionRef = (id: number) => `S-${id}`;

/** "you" for the person, or the agent's name as the window shows it ("Writer"). */
const whoWords = (who: string | null) => (who === null ? "you" : input.agentLabel(who));

/** Who started a session, from the starter's own Actor. */
function startedBy(actor: Actor): SessionRecord["startedBy"] {
  if (actor.kind === "you" && actor.via === "window") return "window";
  if (actor.kind !== "app" && actor.via === "command line") return "command line";
  return "app";
}

interface SessionRow {
  id: number;
  task_id: number;
  agent: string;
  attended: number;
  started_by: SessionRecord["startedBy"];
  handoff: number;
  place: string | null;
  started_at: string;
  ended_at: string | null;
  ended_unfinished: number | null;
}

const sessionFromRow = (row: unknown): SessionRecord => {
  const r = row as SessionRow;
  return {
    id: r.id,
    ref: sessionRef(r.id),
    taskId: r.task_id,
    agent: r.agent,
    attended: r.attended === 1,
    startedBy: r.started_by,
    handoff: r.handoff === 1,
    place: r.place,
    startedAt: r.started_at,
    endedAt: r.ended_at,
    endedUnfinished: r.ended_unfinished === null ? null : r.ended_unfinished === 1,
  };
};

const SESSION_FILTER_FIELDS = ["taskId", "live", "startedSince", "handoff", "limit"] as const;

/** Where a session runs: Rex's ID for its pane ("block:01a1..."). */
const PLACE_MAX = 200;
const PLACE = new RegExp(`^[A-Za-z0-9:._-]{1,${PLACE_MAX}}$`);

/**
 * An open task's group (groups.ts, timeGroup, case for case) as its place in
 * TIME_GROUPS: 0 past due to 4 no date. Its four ?s are today, today, today,
 * tomorrow (rankParams). The window's own read of its groups uses it too
 * (tasks-tab.ts).
 */
export const GROUP_RANK = `CASE
    WHEN coalesce(t.due_day, t.defer_day) IS NULL THEN 4
    WHEN t.due_day IS NULL AND t.defer_day < ? THEN 1
    WHEN coalesce(t.due_day, t.defer_day) < ? THEN 0
    WHEN coalesce(t.due_day, t.defer_day) = ? THEN 1
    WHEN coalesce(t.due_day, t.defer_day) = ? THEN 2
    ELSE 3
  END`;
export const rankParams = (day: Day): Day[] => [day, day, day, addDays(day, 1)];
/** The order inside a group (groups.ts, compareInGroup): due day, soonest first, none last; then place; then ID. */
export const IN_GROUP_ORDER = "t.due_day IS NULL, t.due_day, t.position, t.id";

/**
 * Order "list" reads in the exact order a list shows (groups.ts, inListOrder):
 * open before finished; open ones by group (timeGroup, case for case, on the
 * day and the next), then compareInGroup's due day, place and ID; finished
 * ones newest first. So the most the store reads at once are the tasks a list
 * shows first, never the newest made (M-3), and never short of a task the person
 * dragged to the top (B8R-6). The four ?s are today, today, today, tomorrow.
 */
const LIST_ORDER = `t.status IN ('done', 'dropped'), t.finished_at DESC, CASE WHEN t.status IN ('done', 'dropped') THEN -t.id END,
  ${GROUP_RANK},
  ${IN_GROUP_ORDER}`;

/**
 * The query listTasks runs for a filter on `day`, checked, and for order
 * "list" how many to keep once they are in list order. Exported so a test
 * can ask SQLite how it runs it. `where` and `whereParams` are the filter
 * alone, which countTasks counts with.
 */
export function listQuery(
  actor: Actor,
  filter: TaskFilter,
  day: Day,
): { sql: string; params: (string | number | null)[]; reviewDay: Day | null; cut: number | null; where: string; whereParams: (string | number | null)[] } {
  const f = input.onlyFields(filter, FILTER_FIELDS, "A filter");
  const where: string[] = [];
  const params: (string | number | null)[] = [];

  let order = "t.id DESC";
  const orderParams: Day[] = [];
  if (f.order === "finished") order = "t.finished_at DESC, t.id DESC";
  else if (f.order === "list") {
    order = LIST_ORDER;
    orderParams.push(...rankParams(day));
  }
  else if (f.order !== undefined && f.order !== "made") throw invalid(`The order must be "made", "finished" or "list".`);

  let statuses: Status[] = ["open", "in_progress"];
  if (f.status !== undefined) {
    if (!Array.isArray(f.status) || f.status.some((s) => !STATUSES.includes(s as Status))) {
      throw invalid(`Status must be a list of: ${STATUSES.join(", ")}.`);
    }
    if (f.status.length > 0) statuses = f.status as Status[];
  }
  // Newest finished first walks the index on finished_at and stops at the
  // limit. The + keeps SQLite from picking the status index instead, which
  // would read every finished task to sort them.
  where.push(`${f.order === "finished" ? "+" : ""}t.status IN (${statuses.map(() => "?").join(", ")})`);
  params.push(...statuses);

  if (f.text !== undefined && f.text !== null) {
    if (typeof f.text !== "string") throw invalid("Search words must be text.");
    // Each word must be found, in the title or the notes (M-5). One clause
    // however many words, so a long search can't outgrow SQLite's limits.
    const words = f.text.trim().toLowerCase().split(/\s+/).filter((w) => w !== "");
    if (words.length > 0) {
      where.push("tasks_has_words(t.title, t.notes, ?)");
      params.push(words.join(" "));
    }
  }
  if (f.who === null) where.push("t.who IS NULL");
  else if (f.who !== undefined) {
    // Whatever its capitals: "Writer" is the writer (Batch 7, R-2).
    where.push("t.who = ? COLLATE NOCASE");
    params.push(input.agent(f.who));
  }
  if (f.deferred !== undefined && typeof f.deferred !== "boolean") throw invalid("Whether to include deferred tasks must be true or false.");
  if (f.deferred !== true) {
    // Hidden until their day: open and in-progress tasks deferred past today.
    where.push("(t.status IN ('done', 'dropped') OR t.defer_day IS NULL OR t.defer_day <= ?)");
    params.push(day);
  }
  if (f.waiting !== undefined) {
    if (typeof f.waiting !== "boolean") throw invalid("Whether to take tasks waiting for your OK must be true or false.");
    where.push(`t.waiting_for_ok = ${f.waiting ? 1 : 0}`);
  }
  const reviewDay = f.review === undefined ? null : input.day(f.review, "The day for Review");
  if (reviewDay !== null) {
    // Found from the mark, finished since a day before Review's oldest day
    // (so a clock change can't hide one); inReview below has the last word.
    where.push("t.to_review = 1", "t.finished_at >= ?");
    params.push(startOf(addDays(reviewDay, -REVIEW_DAYS)));
  }
  scope(actor, where, params);
  const limit = input.limit(f.limit);
  // In list order the cut comes after ordering, so the query reads as many as the store ever does.
  const cut = f.order === "list" ? limit : null;

  return {
    sql: `${TASK_SELECT} WHERE ${where.join(" AND ")} ORDER BY ${order} LIMIT ?`,
    params: [...params, ...orderParams, cut === null ? limit : input.LIMITS.listMax],
    reviewDay,
    cut,
    where: where.join(" AND "),
    whereParams: params,
  };
}

/** A started session sees only its own task and the ones it added that you haven't approved (access.inScope). */
function scope(actor: Actor, where: string[], params: (string | number | null)[]): void {
  if (actor.kind !== "started session") return;
  where.push("(t.id = ? OR (t.origin_session_id = ? AND t.approved_at IS NULL))");
  params.push(actor.session.taskId, actor.session.id);
}

/** Opens the file and returns the store. index.ts's openStore calls this. */
export function createStore(file: string, options: OpenOptions, defaultCopies: string): Store {
  const db = openDatabase(file, options.busyTimeoutMs ?? DEFAULT_BUSY_TIMEOUT_MS);
  // Search: whether each of the words (lower case, one space apart) is in the
  // title or the notes, as they are, so % and _ mean themselves. Case-blind
  // beyond plain English letters (SQLite's own only folds A to Z).
  const lower = (text: unknown) => (typeof text === "string" ? text.toLowerCase() : "");
  db.function("tasks_has_words", { deterministic: true }, (title, notes, words) => {
    const t = lower(title);
    let n: string | undefined; // Notes can be long: folded only when a word isn't in the title.
    return String(words).split(" ").every((word) => t.includes(word) || (n ??= lower(notes)).includes(word)) ? 1 : 0;
  });
  const clock = options.now ?? (() => new Date());
  // What Brega no longer needs to know about reminders is dropped at every
  // open too (db.ts), so it goes even when no agent adds another.
  try {
    sweepReminders(db, clock().toISOString());
  } catch (e) {
    if (!(e instanceof StoreError && e.code === "busy")) {
      db.close();
      throw e;
    }
  }
  return new SqliteStore(file, db, clock, defaultCopies);
}

class SqliteStore implements Store {
  readonly file: string;
  readonly #db: DatabaseSync;
  readonly #clock: () => Date;
  readonly #copies: string;

  constructor(file: string, db: DatabaseSync, clock: () => Date, copies: string) {
    this.file = file;
    this.#db = db;
    this.#clock = clock;
    this.#copies = copies;
  }

  now(): Moment {
    return this.#clock().toISOString();
  }

  close(): void {
    if (this.#db.isOpen) this.#db.close();
  }

  dataVersion(): number {
    return waitingTurn(() => Number((this.#db.prepare("PRAGMA data_version").get() as { data_version: number }).data_version));
  }

  // Reading.

  getTask(actor: Actor, id: TaskId): Task {
    return waitingTurn(() => {
      const task = readTask(this.#db, id);
      checkAccess(actor, "read", task);
      return task;
    });
  }

  listTasks(actor: Actor, filter: TaskFilter = {}): Task[] {
    const day = today(this.#clock());
    const { sql, params, reviewDay, cut } = listQuery(actor, filter, day);
    const found = waitingTurn(() =>
      this.#db
        .prepare(sql)
        .all(...params)
        .map(taskFromRow)
        .filter((task) => inScope(actor, task) && (reviewDay === null || inReview(task, reviewDay))),
    );
    return cut === null ? found : inListOrder(found, day).slice(0, cut);
  }

  countTasks(actor: Actor, filter: TaskFilter = {}): number {
    const { where, whereParams, reviewDay } = listQuery(actor, filter, today(this.#clock()));
    // Review's last word is inReview, in code, so its list can't be counted in SQL.
    if (reviewDay !== null) throw invalid("Review's list can't be counted.");
    // scope() above already keeps a started session to what inScope lets it see.
    return waitingTurn(() => Number((this.#db.prepare(`SELECT count(*) AS n FROM tasks t WHERE ${where}`).get(...whereParams) as { n: number }).n));
  }

  trail(actor: Actor, id: TaskId): TrailEntry[] {
    return waitingTurn(() => {
      checkAccess(actor, "read", readTask(this.#db, id));
      return this.#db.prepare("SELECT * FROM trail WHERE task_id = ? ORDER BY id").all(id).map(trailFromRow);
    });
  }

  cameFrom(actor: Actor, id: TaskId): By {
    return waitingTurn(() => {
      const task = readTask(this.#db, id);
      checkAccess(actor, "read", task);
      if (task.origin.kind !== "app") return task.origin;
      // Each task that made a next one, by the one it made: one read, then a walk back in memory.
      const before = new Map(
        (this.#db.prepare("SELECT id, next_id FROM tasks WHERE next_id IS NOT NULL").all() as { id: number; next_id: number }[]).map((row) => [row.next_id, row.id]),
      );
      let origin = task.origin;
      let at: number | undefined = task.id;
      const seen = new Set<number>();
      while (origin.kind === "app" && at !== undefined && !seen.has(at)) {
        seen.add(at);
        at = before.get(at);
        if (at !== undefined) origin = readTask(this.#db, at).origin;
      }
      return origin;
    });
  }

  changedByRun(actor: Actor, id: TaskId): boolean {
    return this.runTouched(actor, id) !== null;
  }

  runTouched(actor: Actor, id: TaskId): "changed" | "asked" | null {
    return waitingTurn(() => {
      const task = readTask(this.#db, id);
      checkAccess(actor, "read", task);
      // The task, and each one before it in its repeat line: which task came next is set once.
      const before = this.#db.prepare("SELECT id FROM tasks WHERE next_id = ?");
      // A change by a run nobody watched: a session Brega started, or one with the mark (B36-S6).
      const changed = this.#db.prepare(
        "SELECT 1 FROM trail WHERE task_id = ? AND kind = 'changed' AND by_kind IN ('started session', 'own session') AND by_attended = 0 LIMIT 1",
      );
      // A decision about the task asked by a run nobody watched counts as that run changing it: only the fence, not its words or links (B36-S6).
      const asked = this.#db.prepare("SELECT 1 FROM decisions WHERE task_id = ? AND unwatched = 1 LIMIT 1");
      const seen = new Set<number>();
      let onlyAsked = false;
      for (let at: number | undefined = task.id; at !== undefined && !seen.has(at); ) {
        seen.add(at);
        if (changed.get(at) !== undefined) return "changed";
        if (asked.get(at) !== undefined) onlyAsked = true;
        at = (before.get(at) as { id: number } | undefined)?.id;
      }
      return onlyAsked ? "asked" : null;
    });
  }

  handedBack(actor: Actor): Map<TaskId, By> {
    // Each open task of the person's: its latest line that says who has it or what
    // happens next, or that the person changed it. Read from the trail as it is: the
    // trail itself is never touched. Walks each task's own lines newest first
    // (trail_by_task) and stops at the first that counts.
    const where = ["t.status = 'open'", "t.who IS NULL", "l.kind = 'handed_back'", "l.by_kind != 'you'"];
    const params: (string | number | null)[] = [];
    scope(actor, where, params);
    const sql = `SELECT l.* FROM tasks t JOIN trail l ON l.id = (
        SELECT id FROM trail WHERE task_id = t.id
        AND (kind IN (${HANDED_BACK_ENDS.map((k) => `'${k}'`).join(", ")}) OR (kind = 'changed' AND by_kind = 'you'))
        ORDER BY id DESC LIMIT 1
      ) WHERE ${where.join(" AND ")}`;
    return waitingTurn(() => new Map(this.#db.prepare(sql).all(...params).map(trailFromRow).map((line) => [line.taskId, line.by] as const)));
  }

  handoffsDue(actor: Actor): Task[] {
    const where = [
      "t.status = 'open'",
      "t.who IS NOT NULL",
      "t.handoff_at IS NOT NULL",
      "t.handoff_at <= ?",
      "t.waiting_for_ok = 0",
      `t.handoff_tries < ${HANDOFF_TRIES}`,
    ];
    const params: (string | number)[] = [this.now()];
    scope(actor, where, params);
    return waitingTurn(() =>
      this.#db
        .prepare(`${TASK_SELECT} WHERE ${where.join(" AND ")} ORDER BY t.handoff_at, t.id`)
        .all(...params)
        .map(taskFromRow)
        .filter((task) => inScope(actor, task)),
    );
  }

  // Changing.

  addTask(actor: Actor, task: NewTask): Task {
    const t = input.onlyFields(task, NEW_TASK_FIELDS, "A new task");
    const title = input.title(t.title);
    const notes = input.notes(t.notes, unwatched(actor));
    const deferUntil = input.day(t.deferUntil, "Defer until");
    const due = input.day(t.due, "Due");
    const repeat = input.repeat(t.repeat);
    const who = input.who(t.who);
    const suggested = input.suggestedAgent(t.suggestedAgent);

    return immediate(this.#db, () => {
      const at = this.now();
      const by = byOf(actor);
      const waiting = makesWaitingTasks(actor);
      // A run nobody watches adds only so many, so a flood can't bury Review
      // or your list (security review W-4). Counted under the lock.
      if (waiting) {
        const made = this.#db.prepare("SELECT count(*) AS n FROM tasks WHERE origin_session_id = ?").get(by.sessionId) as { n: number };
        if (made.n >= input.LIMITS.unwatchedTasks) {
          throw new StoreError(
            "not_allowed",
            `A session nobody is watching can add at most ${input.LIMITS.unwatchedTasks} tasks, and this one has. Hand your task back instead, with what is left to do.`,
          );
        }
      }
      this.#withinRunLimit(actor, false);
      const { lastInsertRowid } = this.#db
        .prepare(
          `INSERT INTO tasks (title, notes, defer_day, due_day, repeat_every, repeat_interval, repeat_weekdays, who, suggested_agent,
             status, position, waiting_for_ok,
             origin_kind, origin_via, origin_session_id, origin_agent, origin_attended, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'open', ${TOP}, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          title, notes, deferUntil, due, repeat?.every ?? null, repeat?.interval ?? null, weekdaysColumn(repeat), who, suggested,
          waiting ? 1 : 0,
          by.kind, by.via, by.sessionId, by.agent, by.attended === null ? null : by.attended ? 1 : 0, at, at,
        );
      const id = Number(lastInsertRowid);
      this.#trail(actor, id, at, "made", waiting ? "Made this task in a session nobody was watching, so it waits for your OK." : "Made this task.");
      return readTask(this.#db, id);
    });
  }

  updateTask(actor: Actor, id: TaskId, changes: TaskChanges): Task {
    const c = input.onlyFields(changes, CHANGE_FIELDS, "A change");
    const has = (key: string) => c[key] !== undefined;
    const next = {
      title: has("title") ? input.title(c.title) : undefined,
      notes: has("notes") ? input.notes(c.notes, unwatched(actor)) : undefined,
      deferUntil: input.day(c.deferUntil, "Defer until"),
      due: input.day(c.due, "Due"),
      repeat: input.repeat(c.repeat),
      who: input.who(c.who),
      suggestedAgent: input.suggestedAgent(c.suggestedAgent),
    };

    return this.#change(actor, "change", id, (task, at) => {
      const sets: string[] = [];
      const params: (string | number | null)[] = [];
      const said: string[] = [];
      const set = (column: string, value: string | number | null, words: string) => {
        sets.push(`${column} = ?`);
        params.push(value);
        said.push(words);
      };

      if (next.title !== undefined && next.title !== task.title) {
        // Stored, and read back by the window (src/renderer/trail/words.ts) to find the titles in it: never reword it.
        set("title", next.title, `Changed the title from "${task.title}" to "${next.title}".`);
      }
      // Notes changed or cleared: the old text goes on the trail, which only grows,
      // so no version is ever lost. It goes last on the line (below), so it reads
      // back whole. The store writes this line itself, so the 10,000-character
      // limit on lines agents add doesn't apply to it.
      let oldNotes: string | null = null;
      if (next.notes !== undefined && next.notes !== task.notes) {
        if (task.notes === "") set("notes", next.notes, "Added notes.");
        else {
          sets.push("notes = ?");
          params.push(next.notes);
          // Stored, and read back by the window (src/renderer/trail/words.ts) to find the old notes in it: never reword it.
          oldNotes = `${next.notes === "" ? "Cleared" : "Changed"} the notes. They were: ${task.notes}`;
        }
      }
      if (has("deferUntil") && next.deferUntil !== task.deferUntil) {
        const [before, after] = [task.deferUntil, next.deferUntil];
        set(
          "defer_day",
          after,
          before === null ? `Deferred it until ${after}.` : after === null ? "Stopped deferring it." : `Changed Defer until from ${before} to ${after}.`,
        );
      }
      if (has("due") && next.due !== task.due) {
        const [before, after] = [task.due, next.due];
        set("due_day", after, before === null ? `Set Due to ${after}.` : after === null ? "Cleared Due." : `Changed Due from ${before} to ${after}.`);
        // On another day now, so it goes to the top of that day, as a new task would.
        sets.push(`position = ${TOP}`);
      }
      if (has("repeat") && !sameRepeat(next.repeat, task.repeat)) {
        const rule = next.repeat;
        // A repeat taken off, or made daily or weekly, ends its series, so the day
        // of the month the old series kept (repeat_day) goes: set again later, the
        // next one steps from the day the task is on then (Batch 20, F-1). A change
        // between monthly and yearly rules, or of how many, keeps it, and so do Due
        // and Defer until, so neither a defer nor Command-Z of a rule change loses
        // the 31st (Batch 20 review, R-1).
        const keepsDay = rule !== null && (rule.every === "month" || rule.every === "year");
        sets.push("repeat_every = ?", "repeat_interval = ?", "repeat_weekdays = ?", ...(keepsDay ? [] : ["repeat_day = NULL"]));
        params.push(rule?.every ?? null, rule?.interval ?? null, weekdaysColumn(rule));
        said.push(
          task.repeat === null ? `Set it to repeat ${repeatSaid(rule)}.`
          : rule === null ? "Stopped it repeating."
          : `Changed the repeat from ${repeatSaid(task.repeat)} to ${repeatSaid(rule)}.`,
        );
      }
      // A name in other capitals is the same agent, so no change (Batch 7, R-2).
      if (has("who") && !input.sameAgent(next.who, task.who)) {
        set("who", next.who, task.who === null ? `Set Who to ${whoWords(next.who)}.` : `Changed Who from ${whoWords(task.who)} to ${whoWords(next.who)}.`);
        // Setting Who hands nothing off, so a hand-off waiting to start for the old Who is called off.
        if (task.handoffAt !== null) {
          sets.push("handoff_at = NULL");
          said.push(`Called off the hand-off to ${whoWords(task.who)}.`);
        }
      }
      if (has("suggestedAgent") && !input.sameAgent(next.suggestedAgent, task.suggestedAgent)) {
        const [before, after] = [task.suggestedAgent, next.suggestedAgent];
        set(
          "suggested_agent",
          after,
          before === null ? `Suggested ${input.agentLabel(after!)} for it.`
          : after === null ? "Cleared the suggested agent."
          : `Changed the suggested agent from ${input.agentLabel(before)} to ${input.agentLabel(after)}.`,
        );
      }

      if (oldNotes !== null) said.push(oldNotes);
      if (said.length === 0) return; // Nothing changed: no trail line.
      this.#db.prepare(`UPDATE tasks SET ${sets.join(", ")}, updated_at = ? WHERE id = ?`).run(...params, at, task.id);
      this.#trail(actor, task.id, at, "changed", said.join(" "));
    });
  }

  startWork(actor: Actor, id: TaskId): Task {
    return this.#change(actor, "start_work", id, (task, at) => {
      if (task.status === "in_progress") {
        // The app marked it in progress when it started this session, so the
        // session's own start_work is already done: no error, no second line (Batch 6).
        if (actor.kind === "started session" && actor.session.taskId === task.id) return;
        throw invalid(`${task.ref} is already in progress.`);
      }
      this.#mustBeOpen(task, "starting work on it");
      this.#db.prepare("UPDATE tasks SET status = 'in_progress', updated_at = ? WHERE id = ?").run(at, task.id);
      this.#trail(actor, task.id, at, "in_progress", "Started work on it.");
    });
  }

  addTrailLine(actor: Actor, id: TaskId, text: string): TrailEntry {
    const words = input.line(text, "A trail line");
    return immediate(this.#db, () => {
      const task = readTask(this.#db, id);
      checkAccess(actor, "add_trail_line", task);
      this.#withinRunLimit(actor, false);
      const at = this.now();
      this.#db.prepare("UPDATE tasks SET updated_at = ? WHERE id = ?").run(at, task.id);
      return this.#trail(actor, task.id, at, "note", words);
    });
  }

  finishTask(actor: Actor, id: TaskId, note?: string): Task {
    const words = input.optionalLine(note, "A note");
    return this.#change(actor, "finish", id, (task, at) => {
      if (task.status === "done") throw invalid(`${task.ref} is already done.`);
      this.#mustBeOpen(task, "marking it done");
      this.#finish(actor, task, "done", at);
      // Stored, and read back by the window (src/renderer/trail/words.ts) to tell its words from the note: never reword it.
      this.#trail(actor, task.id, at, "done", words === null ? "Marked it done." : `Marked it done: ${words}`);
      this.#makeNext(task, at, actor);
    });
  }

  dropTask(actor: Actor, id: TaskId, note?: string): Task {
    const words = input.optionalLine(note, "A note");
    return this.#change(actor, "drop", id, (task, at) => {
      if (task.status === "dropped") throw invalid(`${task.ref} is already dropped.`);
      this.#mustBeOpen(task, "dropping it");
      this.#finish(actor, task, "dropped", at);
      // Stored, and read back by the window (src/renderer/trail/words.ts) to tell its words from the note: never reword it.
      this.#trail(actor, task.id, at, "dropped", words === null ? "Dropped it." : `Dropped it: ${words}`);
    });
  }

  restoreTask(actor: Actor, id: TaskId, options: { inProgress?: boolean; takeBackNext?: boolean } = {}): Task {
    const status = options.inProgress === true ? "in_progress" : "open";
    const takeBack = options.takeBackNext === true;
    if (takeBack && !(actor.kind === "you" && actor.via === "window")) {
      throw new StoreError("not_allowed", "Only undo in the window takes back the next one of a repeating task.");
    }
    return this.#change(actor, "restore", id, (task, at) => {
      if (task.status !== "done" && task.status !== "dropped") {
        throw invalid(`${task.ref} isn't done or dropped, so there is nothing to bring back.`);
      }
      // Open again, so no longer finished by anyone, and out of Review.
      const finishedBy = "finished_by_kind = NULL, finished_by_via = NULL, finished_by_session_id = NULL, finished_by_agent = NULL, finished_by_attended = NULL";
      this.#db.prepare(`UPDATE tasks SET status = ?, to_review = 0, finished_at = NULL, ${finishedBy}, updated_at = ? WHERE id = ?`).run(status, at, task.id);
      this.#trail(actor, task.id, at, "restored", status === "in_progress" ? "Brought it back, in progress." : "Brought it back.");
      if (takeBack) this.#takeBackNext(task, at);
    });
  }

  handOff(actor: Actor, id: TaskId, agent: string, at?: Date): Task {
    const name = input.agent(agent);
    const start = at === undefined ? undefined : input.moment(at);
    return this.#change(actor, "hand_off", id, (task, now) => {
      this.#mustBeOpen(task, "handing it off");
      const clock = this.#clock();
      const when = start ?? clock;
      // Every hand-off the store accepts starts its tries again, so the hand-off
      // its trail line promises can start (Batch 40, B40-2). A run Brega
      // started that nobody watched is refused any hand-off before this
      // (access.ts, rule 4). A session the person opened themselves gets here
      // even when whatever started it marked it as one nobody watches
      // (NOBODY_WATCHING_ENV: the connector keeps that mark on the record
      // only), so such a session restarts the count too, as it did before
      // Batch 40. The day's cap on hand-off starts holds whatever the count.
      // The app's own handing off again never resets it.
      const tries = actor.kind === "app" ? "" : ", handoff_tries = 0";
      this.#db
        .prepare(`UPDATE tasks SET who = ?, handoff_at = ?, status = 'open'${tries}, updated_at = ? WHERE id = ?`)
        .run(name, when.toISOString(), now, task.id);
      // The day, as the window writes days, and no time of day: only agents see that (spec, "Hand-offs"; Batch 7, R-5).
      const words = when.getTime() <= clock.getTime() ? "to start now" : `to start ${shortDay(input.localDay(when), today(clock))}`;
      this.#trail(actor, task.id, now, "handed_off", `Handed to ${input.agentLabel(name)}, ${words}.`);
    });
  }

  handBack(actor: Actor, id: TaskId, reason: string): Task {
    const why = input.line(reason, "The reason");
    return this.#change(actor, "hand_back", id, (task, at) => {
      this.#mustBeOpen(task, "handing it back");
      // Its tries are kept until the next hand-off: see handOff.
      this.#db
        .prepare("UPDATE tasks SET who = NULL, handoff_at = NULL, status = 'open', updated_at = ? WHERE id = ?")
        .run(at, task.id);
      // Stored, and read back by the window (src/renderer/trail/words.ts) to tell its words from the reason: never reword it.
      this.#trail(actor, task.id, at, "handed_back", `Handed back to you: ${why}`);
    });
  }

  moveTask(actor: Actor, id: TaskId, before: TaskId | null): Task {
    return this.#change(actor, "move", id, (task) => {
      this.#mustBeOpen(task, "moving it");
      if (before !== null) {
        const next = readTask(this.#db, before);
        if (next.id === task.id) throw invalid(`${task.ref} can't go before itself.`);
        if (next.status === "done" || next.status === "dropped") throw invalid(`${next.ref} is ${next.status}, so ${task.ref} can't go next to it.`);
        if (next.due !== task.due) {
          throw invalid(`${task.ref} and ${next.ref} are due on different days. Change its due day first, then move it.`);
        }
      }
      // The day's open tasks in their order, with this one put in its new place, numbered again from 1.
      const day = this.#db
        .prepare("SELECT id FROM tasks WHERE due_day IS ? AND status IN ('open', 'in_progress') AND id != ? ORDER BY position, id")
        .all(task.due, task.id)
        .map((r) => r.id as number);
      const at = before === null ? day.length : day.indexOf(before);
      day.splice(at, 0, task.id);
      const place = this.#db.prepare("UPDATE tasks SET position = ? WHERE id = ? AND position IS NOT ?");
      day.forEach((taskId, i) => place.run(i + 1, taskId, i + 1));
      // Its order says nothing about the task itself: no trail line, and it isn't marked as changed.
    });
  }

  // Sessions.

  startSession(actor: Actor, taskId: TaskId, agent: string, options: { handoff?: boolean } = {}): { session: SessionRecord; token: string } {
    const name = input.agent(agent);
    const handoff = options.handoff === true;
    return immediate(this.#db, () => {
      const task = readTask(this.#db, taskId);
      checkAccess(actor, "start_session", task);
      this.#mustBeOpen(task, "starting an agent on it");
      const at = this.now();
      const live = this.#db.prepare("SELECT * FROM sessions WHERE task_id = ? AND ended_at IS NULL ORDER BY id DESC LIMIT 1").get(task.id);
      if (live) {
        const running = sessionFromRow(live);
        // Named as the window, the notification and `tasks show` name it: "Writer" (Batch 7's leftover).
        throw new StoreError("running", `${input.agentLabel(running.agent)} is already working on ${task.ref}, in session ${running.ref}.`);
      }
      // A hand-off is started only while it is still due, checked here under
      // the same lock as the start itself (handoffsDue has the same rules).
      // Its name in any capitals: a hand-off stored as "Writer" is the writer's (Batch 7, R-2).
      if (handoff && !(task.status === "open" && input.sameAgent(task.who, name) && task.handoffAt !== null && task.handoffAt <= at && task.handoffTries < HANDOFF_TRIES)) {
        throw new StoreError("not_due", `${task.ref}'s hand-off isn't due any more, so nothing was started.`);
      }
      const attended = startsAttended(actor);
      const token = randomBytes(32).toString("base64url");
      const { lastInsertRowid } = this.#db
        .prepare("INSERT INTO sessions (task_id, agent, attended, started_by, handoff, token_hash, started_at) VALUES (?, ?, ?, ?, ?, ?, ?)")
        .run(task.id, name, attended ? 1 : 0, startedBy(actor), handoff ? 1 : 0, hashToken(token), at);
      const sessionId = Number(lastInsertRowid);
      // Any start calls off a waiting hand-off, but only a hand-off start
      // counts as one of its tries: a Start from the window doesn't (S-1).
      // The check above makes sure a hand-off start has one waiting.
      this.#db
        .prepare("UPDATE tasks SET status = 'in_progress', who = ?, handoff_at = NULL, handoff_tries = handoff_tries + ?, updated_at = ? WHERE id = ?")
        .run(name, handoff ? 1 : 0, at, task.id);
      const how = attended ? "from the window" : "with nobody watching";
      this.#trail(actor, task.id, at, "session_started", `Started ${input.agentLabel(name)} on it in session ${sessionRef(sessionId)}, ${how}.`);
      return { session: this.#session(sessionId)!, token };
    });
  }

  sessionByToken(token: string): SessionRecord | null {
    if (typeof token !== "string" || token === "") return null;
    return waitingTurn(() => {
      const row = this.#db.prepare("SELECT * FROM sessions WHERE token_hash = ?").get(hashToken(token));
      return row ? sessionFromRow(row) : null;
    });
  }

  setSessionPlace(actor: Actor, sessionId: number, place: string): SessionRecord {
    if (actor.kind !== "you" && actor.kind !== "app") {
      throw new StoreError("not_allowed", "Only the app notes where a session runs.");
    }
    if (typeof place !== "string" || !PLACE.test(place)) {
      throw invalid(`Where a session runs must be an ID: letters, digits, ":", ".", "_" or "-", at most ${PLACE_MAX} characters.`);
    }
    const where = place;
    return immediate(this.#db, () => {
      const session = this.#session(sessionId);
      if (!session) throw new StoreError("not_found", `There is no session ${sessionRef(sessionId)}.`);
      if (session.place === where) return session;
      if (session.place !== null) throw invalid(`Session ${session.ref} already has its place.`);
      if (session.endedAt !== null) throw invalid(`Session ${session.ref} has ended.`);
      this.#db.prepare("UPDATE sessions SET place = ? WHERE id = ?").run(where, session.id);
      return this.#session(session.id)!;
    });
  }

  sessions(actor: Actor, filter: SessionFilter = {}): SessionRecord[] {
    const f = input.onlyFields(filter, SESSION_FILTER_FIELDS, "A session filter");
    const where: string[] = [];
    const params: (string | number)[] = [];
    if (f.taskId !== undefined) {
      if (typeof f.taskId !== "number" || !Number.isSafeInteger(f.taskId) || f.taskId < 1) throw invalid("That isn't a task.");
      where.push("task_id = ?");
      params.push(f.taskId);
    }
    if (f.live !== undefined) {
      if (typeof f.live !== "boolean") throw invalid("Whether a session is live must be true or false.");
      where.push(f.live ? "ended_at IS NULL" : "ended_at IS NOT NULL");
    }
    if (f.startedSince !== undefined) {
      if (typeof f.startedSince !== "string") throw invalid("The start must be a moment.");
      where.push("started_at >= ?");
      params.push(input.moment(new Date(f.startedSince)).toISOString());
    }
    if (f.handoff !== undefined) {
      if (typeof f.handoff !== "boolean") throw invalid("Whether a session was a hand-off must be true or false.");
      where.push(`handoff = ${f.handoff ? 1 : 0}`);
    }
    if (actor.kind === "started session") {
      where.push("id = ?");
      params.push(actor.session.id);
    }
    const limit = input.limit(f.limit);
    const sql = `SELECT * FROM sessions${where.length ? ` WHERE ${where.join(" AND ")}` : ""} ORDER BY id DESC LIMIT ?`;
    return waitingTurn(() => this.#db.prepare(sql).all(...params, limit).map(sessionFromRow));
  }

  endSession(actor: Actor, sessionId: number): SessionRecord {
    return immediate(this.#db, () => {
      const session = this.#session(sessionId);
      if (!session) throw new StoreError("not_found", `There is no session ${sessionRef(sessionId)}.`);
      if (actor.kind === "started session" && actor.session.id !== session.id) {
        throw new StoreError("not_allowed", "A session can only end itself.");
      }
      if (session.endedAt !== null) return session;
      const at = this.now();
      const task = readTask(this.#db, session.taskId);
      // Still in progress: the session left it unfinished, and it goes back.
      const unfinished = task.status === "in_progress";
      const said = `Session ${session.ref} (${input.agentLabel(session.agent)})`;
      let words = `${said} ended.`;
      if (unfinished && !input.sameAgent(task.who, session.agent)) {
        // Who was changed while it ran: that change stands, and no hand-off is tried again (M-7).
        this.#db.prepare("UPDATE tasks SET status = 'open', updated_at = ? WHERE id = ?").run(at, task.id);
        words = `${said} ended before ${task.ref} was done. It stays with ${whoWords(task.who)}.`;
      } else if (unfinished && session.handoff && task.handoffTries < HANDOFF_TRIES) {
        this.#db
          .prepare("UPDATE tasks SET status = 'open', who = ?, handoff_at = ?, updated_at = ? WHERE id = ?")
          .run(session.agent, at, at, task.id);
        words = `${said} ended before ${task.ref} was done. It will be tried once more.`;
      } else if (unfinished) {
        this.#db.prepare("UPDATE tasks SET status = 'open', who = NULL, handoff_at = NULL, updated_at = ? WHERE id = ?").run(at, task.id);
        words = session.handoff
          ? `${said} ended before ${task.ref} was done, for the second time, so it is back with you.`
          : `${said} ended before ${task.ref} was done, so it is back with you.`;
      } else {
        this.#db.prepare("UPDATE tasks SET updated_at = ? WHERE id = ?").run(at, task.id);
      }
      this.#db.prepare("UPDATE sessions SET ended_at = ?, ended_unfinished = ? WHERE id = ?").run(at, unfinished ? 1 : 0, session.id);
      this.#trail(actor, task.id, at, "session_ended", words);
      return this.#session(session.id)!;
    });
  }

  makeDailyCopy(folder?: string, keep?: number): string | null {
    return makeDailyCopy(this.#db, this.#clock(), folder ?? this.#copies, keep ?? DEFAULT_KEEP);
  }

  // Helpers.

  /** One change to one task: read it under the lock, check the caller, change it, return it as it now is. */
  #change(actor: Actor, action: Action, id: TaskId, fn: (task: Task, at: Moment) => void): Task {
    return immediate(this.#db, () => {
      const task = readTask(this.#db, id);
      checkAccess(actor, action, task);
      this.#withinRunLimit(actor, action === "finish" || action === "hand_back");
      fn(task, this.now());
      return readTask(this.#db, id);
    });
  }

  /** A session nobody is watching writes on the trail only so many times (db.ts, withinRunLimit). */
  #withinRunLimit(actor: Actor, ending: boolean): void {
    withinRunLimit(this.#db, actor, ending);
  }

  #mustBeOpen(task: Task, doing: string): void {
    if (task.status === "done" || task.status === "dropped") {
      throw invalid(`${task.ref} is ${task.status === "done" ? "done" : "dropped"}. Bring it back before ${doing}.`);
    }
  }

  #trail(actor: Actor, taskId: TaskId, at: Moment, kind: TrailKind, text: string): TrailEntry {
    // The app says why it acted, on the same line.
    const words = actor.kind === "app" ? `${text.replace(/\.$/, "")} (${actor.why}).` : text;
    return addTrail(this.#db, taskId, at, byOf(actor), kind, words);
  }

  /**
   * Marks it done or dropped, with who did it. Done or dropped by an agent,
   * it is put in front of you, in Review (access.marksForReview).
   * A pending hand-off is called off, so bringing it back starts nothing.
   */
  #finish(actor: Actor, task: Task, status: "done" | "dropped", at: Moment): void {
    const by = byOf(actor);
    this.#db
      .prepare(
        `UPDATE tasks SET status = ?, finished_at = ?, handoff_at = NULL, to_review = ?,
           finished_by_kind = ?, finished_by_via = ?, finished_by_session_id = ?, finished_by_agent = ?, finished_by_attended = ?,
           updated_at = ? WHERE id = ?`,
      )
      .run(
        status, at, marksForReview(actor) ? 1 : 0,
        by.kind, by.via, by.sessionId, by.agent, by.attended === null ? null : by.attended ? 1 : 0,
        at, task.id,
      );
  }

  /**
   * A repeating task just done makes its next one (Store.finishTask says
   * what it holds), in the same change. None if it was made before. A
   * monthly or yearly next one keeps the day of the month it was given
   * (repeat.ts, dayKept), so month ends don't drift (Batch 4's F3).
   *
   * The next one waits for your OK (Safety, rule 1) when its words may
   * have come from a run nobody watched: the old one was still waiting, a
   * run nobody watched is the one finishing it, or such a run ever changed
   * it (its title, notes or repeat, say, before handing it back). Otherwise
   * a run could rewrite its task, make it repeat, and get a fresh task that
   * skips the rule (review F1, Batch 4).
   */
  #makeNext(old: Task, at: Moment, finisher: Actor): void {
    if (old.repeat === null) return;
    const made = this.#db.prepare("SELECT next_id, repeat_day FROM tasks WHERE id = ?").get(old.id) as { next_id: number | null; repeat_day: number | null };
    if (made.next_id !== null) return;
    const day = today(this.#clock());
    const days = nextDays(old, day, made.repeat_day);
    if (days === null) return;
    const app: Actor = { kind: "app", why: `it repeats ${repeatWords(old.repeat)}` };
    const by = byOf(app);
    const changedUnwatched = this.#db
      .prepare("SELECT 1 FROM trail WHERE task_id = ? AND kind = 'changed' AND by_kind = 'started session' AND by_attended = 0 LIMIT 1")
      .get(old.id);
    const waits = old.waitingForOk || makesWaitingTasks(finisher) || changedUnwatched !== undefined;
    const { lastInsertRowid } = this.#db
      .prepare(
        `INSERT INTO tasks (title, notes, defer_day, due_day, repeat_every, repeat_interval, repeat_weekdays, repeat_day, suggested_agent,
           status, position, waiting_for_ok, origin_kind, origin_via, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'open', ${TOP}, ?, ?, ?, ?, ?)`,
      )
      .run(
        old.title, old.notes, days.deferUntil, days.due, old.repeat.every, old.repeat.interval, weekdaysColumn(old.repeat), days.repeatDay,
        old.who ?? old.suggestedAgent, waits ? 1 : 0, by.kind, by.via, at, at,
      );
    const next = taskRef(Number(lastInsertRowid));
    this.#db.prepare("UPDATE tasks SET next_id = ? WHERE id = ?").run(lastInsertRowid, old.id);
    this.#trail(app, Number(lastInsertRowid), at, "made", `Made this task, the next one after ${old.ref}.`);
    const when = days.due !== null ? `due ${shortDay(days.due, day)}` : `deferred until ${shortDay(days.deferUntil!, day)}`;
    this.#trail(app, old.id, at, "next", `The next one is ${next}, ${when}.`);
  }

  /**
   * The window undid its own finish of `task` (as it was before being
   * brought back): the next one that finish made goes too, if nobody has
   * touched it since it was made: no part changed, its status the same, and
   * no line on its trail but its making. Nothing is removed for good, so it
   * is dropped, by the app, with a line that says why, and the finished
   * task's link to it is cleared (the database allows that only for a next
   * one the app dropped), so finishing it again makes a next one again. A
   * next one someone touched stays. Either way the task's trail says which
   * (repeat.ts, nextUndoneWords), and the window's notice says it from there.
   * A next one made by an earlier finish (the task was brought back and
   * done again) stays, and if it is still open the trail says so (review
   * B6-2). A finish with no next one at all adds nothing.
   */
  #takeBackNext(task: Task, at: Moment): void {
    if (task.status !== "done" || task.finishedBy?.kind !== "you" || task.finishedBy.via !== "window") return;
    const link = this.#db.prepare("SELECT next_id FROM tasks WHERE id = ?").get(task.id) as { next_id: number | null };
    if (link.next_id === null) return;
    const next = readTask(this.#db, link.next_id);
    const app = byOf({ kind: "app", why: "undo" });
    if (next.createdAt !== task.finishedAt) {
      if (next.status === "open" || next.status === "in_progress") addTrail(this.#db, task.id, at, app, "next", nextUndoneWords(next.ref, "earlier"));
      return;
    }
    const lines = this.#db.prepare("SELECT count(*) AS n FROM trail WHERE task_id = ?").get(next.id) as { n: number };
    const untouched = next.status === "open" && next.updatedAt === next.createdAt && lines.n === 1;
    if (untouched) {
      this.#finish({ kind: "app", why: "undo" }, next, "dropped", at);
      addTrail(this.#db, next.id, at, app, "dropped", `Taken back: the finish of ${task.ref} that made it was undone.`);
      this.#db.prepare("UPDATE tasks SET next_id = NULL WHERE id = ?").run(task.id);
    }
    addTrail(this.#db, task.id, at, app, "next", nextUndoneWords(next.ref, untouched ? "taken back" : "changed"));
  }

  #session(id: number): SessionRecord | null {
    if (!Number.isSafeInteger(id) || id < 1) return null;
    const row = this.#db.prepare("SELECT * FROM sessions WHERE id = ?").get(id);
    return row ? sessionFromRow(row) : null;
  }
}
