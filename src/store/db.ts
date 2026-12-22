// The database file itself: opening it, its layout and upgrades, short
// transactions that wait their turn, the copy before an update, and the
// helpers the store's parts share (the store in open.ts, and the window's own
// doors: approve.ts, review.ts and tasks-tab.ts; the daily copies in copies.ts).
//
// The rules the store keeps are also kept here, in the database, by
// triggers (step 2 below). So even a bug in this code, or another program
// writing to the file with plain SQL, can't change the trail, change where a
// task came from, remove anything, or set or clear the waiting-for-OK mark
// other than by approving. (A program that drops the triggers first can do
// anything: the file is yours, readable by your user only. The next open
// by the window, the command line or a connector puts them back.)

import { chmodSync, closeSync, existsSync, mkdirSync, openSync, readSync, renameSync, rmSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { inScope, ONLY_YOU, refusal, type Action } from "./access.ts";
import { APP_NAME } from "../name.ts";
import { LIMITS } from "./inputs.ts";
import { REMINDER_WINDOW_MINUTES, StoreError, taskRef, type Actor, type By, type Moment, type RepeatRule, type Task, type TaskId, type TrailEntry, type TrailKind, type Weekday } from "./types.ts";

/** How long a change waits for another program to finish with the file, by default. */
export const DEFAULT_BUSY_TIMEOUT_MS = 10_000;

/**
 * The layout, one numbered step per version, applied in order. A file at
 * version N has had steps 1 to N. Never change a step that has shipped: add
 * the next one. Step 1 is the data, step 2 the rules (kept as two steps so
 * the upgrade path is exercised from the start).
 */
export const SCHEMA_STEPS: readonly string[] = [
  // 1: the tables.
  `
  CREATE TABLE projects (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    name_key TEXT NOT NULL UNIQUE,
    created_at TEXT NOT NULL
  );
  CREATE TABLE tasks (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    title TEXT NOT NULL,
    notes TEXT NOT NULL DEFAULT '',
    project_id INTEGER REFERENCES projects(id),
    when_day TEXT,
    due_day TEXT,
    repeat TEXT CHECK (repeat IN ('daily', 'weekly', 'monthly', 'yearly')),
    who TEXT,
    status TEXT NOT NULL CHECK (status IN ('open', 'in_progress', 'done', 'dropped')),
    handoff_at TEXT,
    handoff_tries INTEGER NOT NULL DEFAULT 0,
    waiting_for_ok INTEGER NOT NULL DEFAULT 0,
    approved_at TEXT,
    origin_kind TEXT NOT NULL CHECK (origin_kind IN ('you', 'own session', 'started session', 'app')),
    origin_via TEXT,
    origin_session_id INTEGER REFERENCES sessions(id),
    origin_agent TEXT,
    origin_attended INTEGER,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    finished_at TEXT
  );
  CREATE INDEX tasks_by_status ON tasks(status);
  CREATE INDEX tasks_by_session ON tasks(origin_session_id) WHERE origin_session_id IS NOT NULL;
  CREATE INDEX tasks_by_handoff ON tasks(handoff_at) WHERE handoff_at IS NOT NULL;
  CREATE TABLE sessions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    task_id INTEGER NOT NULL REFERENCES tasks(id),
    agent TEXT NOT NULL,
    attended INTEGER NOT NULL,
    started_by TEXT NOT NULL CHECK (started_by IN ('window', 'command line', 'app')),
    token_hash TEXT NOT NULL UNIQUE,
    started_at TEXT NOT NULL,
    ended_at TEXT
  );
  CREATE TABLE trail (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    task_id INTEGER NOT NULL REFERENCES tasks(id),
    at TEXT NOT NULL,
    by_kind TEXT NOT NULL CHECK (by_kind IN ('you', 'own session', 'started session', 'app')),
    by_via TEXT,
    by_session_id INTEGER REFERENCES sessions(id),
    by_agent TEXT,
    by_attended INTEGER,
    kind TEXT NOT NULL,
    text TEXT NOT NULL
  );
  CREATE INDEX trail_by_task ON trail(task_id, id);
  `,
  // 2: the rules, kept by the database whoever writes to it.
  `
  CREATE TRIGGER trail_no_change BEFORE UPDATE ON trail
  BEGIN SELECT RAISE(ABORT, 'A trail line can''t be changed: the trail only grows.'); END;
  CREATE TRIGGER trail_no_remove BEFORE DELETE ON trail
  BEGIN SELECT RAISE(ABORT, 'A trail line can''t be removed: the trail only grows.'); END;
  CREATE TRIGGER trail_no_replace BEFORE INSERT ON trail
  WHEN NEW.id IS NOT NULL AND EXISTS (SELECT 1 FROM trail WHERE id = NEW.id)
  BEGIN SELECT RAISE(ABORT, 'A trail line can''t be written over: the trail only grows.'); END;

  CREATE TRIGGER tasks_no_remove BEFORE DELETE ON tasks
  BEGIN SELECT RAISE(ABORT, 'A task can''t be removed for good. Drop it instead: it can be brought back.'); END;
  CREATE TRIGGER tasks_no_replace BEFORE INSERT ON tasks
  WHEN NEW.id IS NOT NULL AND EXISTS (SELECT 1 FROM tasks WHERE id = NEW.id)
  BEGIN SELECT RAISE(ABORT, 'A task can''t be written over.'); END;
  CREATE TRIGGER tasks_origin_fixed BEFORE UPDATE ON tasks
  WHEN NEW.id IS NOT OLD.id
    OR NEW.origin_kind IS NOT OLD.origin_kind
    OR NEW.origin_via IS NOT OLD.origin_via
    OR NEW.origin_session_id IS NOT OLD.origin_session_id
    OR NEW.origin_agent IS NOT OLD.origin_agent
    OR NEW.origin_attended IS NOT OLD.origin_attended
    OR NEW.created_at IS NOT OLD.created_at
  BEGIN SELECT RAISE(ABORT, 'Where a task came from is set once and can''t be changed.'); END;
  CREATE TRIGGER tasks_ok_only_by_approving BEFORE UPDATE ON tasks
  WHEN (NEW.waiting_for_ok IS NOT OLD.waiting_for_ok OR NEW.approved_at IS NOT OLD.approved_at)
    AND NOT (OLD.waiting_for_ok IS 1 AND NEW.waiting_for_ok IS 0
             AND OLD.approved_at IS NULL AND NEW.approved_at IS NOT NULL)
  BEGIN SELECT RAISE(ABORT, 'The waiting-for-OK mark is cleared only by approving, and is never set again.'); END;
  CREATE TRIGGER tasks_ok_when_made BEFORE INSERT ON tasks
  WHEN NEW.approved_at IS NOT NULL
    OR NEW.waiting_for_ok NOT IN (0, 1)
    OR (NEW.origin_kind IS 'started session' AND (
         NEW.origin_session_id IS NULL
         OR NEW.origin_attended IS NOT (SELECT attended FROM sessions WHERE id = NEW.origin_session_id)
         OR (NEW.origin_attended IS 0 AND NEW.waiting_for_ok IS NOT 1)))
  BEGIN SELECT RAISE(ABORT, 'A task made by a session nobody watched must wait for your OK, and only approving clears that.'); END;

  CREATE TRIGGER projects_no_remove BEFORE DELETE ON projects
  BEGIN SELECT RAISE(ABORT, 'A project can''t be removed for good.'); END;

  CREATE TRIGGER sessions_no_remove BEFORE DELETE ON sessions
  BEGIN SELECT RAISE(ABORT, 'A session''s record can''t be removed.'); END;
  CREATE TRIGGER sessions_no_replace BEFORE INSERT ON sessions
  WHEN NEW.id IS NOT NULL AND EXISTS (SELECT 1 FROM sessions WHERE id = NEW.id)
  BEGIN SELECT RAISE(ABORT, 'A session''s record can''t be written over.'); END;
  CREATE TRIGGER sessions_watched_only_from_window BEFORE INSERT ON sessions
  WHEN NEW.attended NOT IN (0, 1) OR (NEW.attended IS 1 AND NEW.started_by IS NOT 'window')
  BEGIN SELECT RAISE(ABORT, 'Only a session started from the window counts as watched.'); END;
  CREATE TRIGGER sessions_fixed BEFORE UPDATE ON sessions
  WHEN NEW.id IS NOT OLD.id
    OR NEW.task_id IS NOT OLD.task_id
    OR NEW.agent IS NOT OLD.agent
    OR NEW.attended IS NOT OLD.attended
    OR NEW.started_by IS NOT OLD.started_by
    OR NEW.token_hash IS NOT OLD.token_hash
    OR NEW.started_at IS NOT OLD.started_at
    OR OLD.ended_at IS NOT NULL
  BEGIN SELECT RAISE(ABORT, 'A session''s record is set when it starts. Only its end can be added, once.'); END;
  `,
  // 3: the spec's review (2026-11-12). Projects go, "When" becomes
  // "Defer until", a repeat is a rule, and a task gets a suggested agent, who
  // finished it, the mark for the person's eyes in Review, and its place in the order.
  // The tasks table is made again without the old parts (SQLite can't drop
  // a column another table points to), keeping every task and its ID: a
  // "When" day carries over as the defer day, an old repeat as its rule, and
  // a done or dropped task's finisher comes from its trail. Each task starts
  // where it was in the lists, newest first. The projects go. Then the
  // rules on tasks from step 2 are made again for the new table, with no
  // change. upgrade() leaves the links between tables unchecked while this
  // runs, and checks them all before it commits.
  `
  CREATE TABLE tasks_new (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    title TEXT NOT NULL,
    notes TEXT NOT NULL DEFAULT '',
    defer_day TEXT,
    due_day TEXT,
    repeat_every TEXT CHECK (repeat_every IN ('day', 'week', 'month', 'year')),
    repeat_interval INTEGER,
    repeat_weekdays TEXT,
    who TEXT,
    suggested_agent TEXT,
    status TEXT NOT NULL CHECK (status IN ('open', 'in_progress', 'done', 'dropped')),
    position INTEGER NOT NULL DEFAULT 0,
    handoff_at TEXT,
    handoff_tries INTEGER NOT NULL DEFAULT 0,
    waiting_for_ok INTEGER NOT NULL DEFAULT 0,
    approved_at TEXT,
    origin_kind TEXT NOT NULL CHECK (origin_kind IN ('you', 'own session', 'started session', 'app')),
    origin_via TEXT,
    origin_session_id INTEGER REFERENCES sessions(id),
    origin_agent TEXT,
    origin_attended INTEGER,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    finished_at TEXT,
    finished_by_kind TEXT CHECK (finished_by_kind IN ('you', 'own session', 'started session', 'app')),
    finished_by_via TEXT,
    finished_by_session_id INTEGER REFERENCES sessions(id),
    finished_by_agent TEXT,
    finished_by_attended INTEGER,
    to_review INTEGER NOT NULL DEFAULT 0 CHECK (to_review IN (0, 1)),
    CHECK ((repeat_every IS NULL) = (repeat_interval IS NULL)),
    CHECK (repeat_weekdays IS NULL OR repeat_every IS 'week')
  );
  INSERT INTO tasks_new (
    id, title, notes, defer_day, due_day, repeat_every, repeat_interval, who, status, position,
    handoff_at, handoff_tries, waiting_for_ok, approved_at,
    origin_kind, origin_via, origin_session_id, origin_agent, origin_attended, created_at, updated_at, finished_at,
    finished_by_kind, finished_by_via, finished_by_session_id, finished_by_agent, finished_by_attended)
  SELECT
    t.id, t.title, t.notes, t.when_day, t.due_day,
    CASE t.repeat WHEN 'daily' THEN 'day' WHEN 'weekly' THEN 'week' WHEN 'monthly' THEN 'month' WHEN 'yearly' THEN 'year' END,
    CASE WHEN t.repeat IS NULL THEN NULL ELSE 1 END,
    t.who, t.status, -t.id,
    t.handoff_at, t.handoff_tries, t.waiting_for_ok, t.approved_at,
    t.origin_kind, t.origin_via, t.origin_session_id, t.origin_agent, t.origin_attended, t.created_at, t.updated_at, t.finished_at,
    f.by_kind, f.by_via, f.by_session_id, f.by_agent, f.by_attended
  FROM tasks t
  LEFT JOIN trail f
    ON t.status IN ('done', 'dropped')
    AND f.id = (SELECT max(id) FROM trail WHERE task_id = t.id AND kind = t.status);
  -- IDs are never reused: the count the old table had reached carries over.
  CREATE TEMP TABLE upgrade_seq AS SELECT max(seq) AS seq FROM sqlite_sequence WHERE name = 'tasks';
  DROP TABLE tasks;
  DROP TABLE projects;
  ALTER TABLE tasks_new RENAME TO tasks;
  DELETE FROM sqlite_sequence WHERE name = 'tasks';
  INSERT INTO sqlite_sequence (name, seq)
    SELECT 'tasks', max(coalesce((SELECT seq FROM temp.upgrade_seq), 0), coalesce((SELECT max(id) FROM tasks), 0));
  DROP TABLE temp.upgrade_seq;

  CREATE INDEX tasks_by_status ON tasks(status);
  CREATE INDEX tasks_by_session ON tasks(origin_session_id) WHERE origin_session_id IS NOT NULL;
  CREATE INDEX tasks_by_handoff ON tasks(handoff_at) WHERE handoff_at IS NOT NULL;

  CREATE TRIGGER tasks_no_remove BEFORE DELETE ON tasks
  BEGIN SELECT RAISE(ABORT, 'A task can''t be removed for good. Drop it instead: it can be brought back.'); END;
  CREATE TRIGGER tasks_no_replace BEFORE INSERT ON tasks
  WHEN NEW.id IS NOT NULL AND EXISTS (SELECT 1 FROM tasks WHERE id = NEW.id)
  BEGIN SELECT RAISE(ABORT, 'A task can''t be written over.'); END;
  CREATE TRIGGER tasks_origin_fixed BEFORE UPDATE ON tasks
  WHEN NEW.id IS NOT OLD.id
    OR NEW.origin_kind IS NOT OLD.origin_kind
    OR NEW.origin_via IS NOT OLD.origin_via
    OR NEW.origin_session_id IS NOT OLD.origin_session_id
    OR NEW.origin_agent IS NOT OLD.origin_agent
    OR NEW.origin_attended IS NOT OLD.origin_attended
    OR NEW.created_at IS NOT OLD.created_at
  BEGIN SELECT RAISE(ABORT, 'Where a task came from is set once and can''t be changed.'); END;
  CREATE TRIGGER tasks_ok_only_by_approving BEFORE UPDATE ON tasks
  WHEN (NEW.waiting_for_ok IS NOT OLD.waiting_for_ok OR NEW.approved_at IS NOT OLD.approved_at)
    AND NOT (OLD.waiting_for_ok IS 1 AND NEW.waiting_for_ok IS 0
             AND OLD.approved_at IS NULL AND NEW.approved_at IS NOT NULL)
  BEGIN SELECT RAISE(ABORT, 'The waiting-for-OK mark is cleared only by approving, and is never set again.'); END;
  CREATE TRIGGER tasks_ok_when_made BEFORE INSERT ON tasks
  WHEN NEW.approved_at IS NOT NULL
    OR NEW.waiting_for_ok NOT IN (0, 1)
    OR (NEW.origin_kind IS 'started session' AND (
         NEW.origin_session_id IS NULL
         OR NEW.origin_attended IS NOT (SELECT attended FROM sessions WHERE id = NEW.origin_session_id)
         OR (NEW.origin_attended IS 0 AND NEW.waiting_for_ok IS NOT 1)))
  BEGIN SELECT RAISE(ABORT, 'A task made by a session nobody watched must wait for your OK, and only approving clears that.'); END;
  `,
  // 4: lists that stay quick however many tasks are finished. The Done tab
  // reads the newest finished first without sorting them all, Review finds
  // what agents finished lately from its mark, and a new task finds the top
  // of the order without reading every task.
  `
  CREATE INDEX tasks_by_finished ON tasks(finished_at);
  CREATE INDEX tasks_to_review ON tasks(finished_at) WHERE to_review = 1;
  CREATE INDEX tasks_by_position ON tasks(position);
  `,
  // 5: sessions that Start and hand-offs run (Batch 3). A session says
  // whether it was started for a hand-off, where it runs (Rex's ID for its
  // pane, added once after the pane opens), and when it ended, whether its
  // task was still in progress. The rule on sessions from step 2 is made
  // again: what a session is stays fixed, and where it runs and its end are
  // each added once. Live sessions are found from their own index.
  `
  ALTER TABLE sessions ADD COLUMN handoff INTEGER NOT NULL DEFAULT 0 CHECK (handoff IN (0, 1));
  ALTER TABLE sessions ADD COLUMN place TEXT;
  ALTER TABLE sessions ADD COLUMN ended_unfinished INTEGER CHECK (ended_unfinished IN (0, 1));
  DROP TRIGGER sessions_fixed;
  CREATE TRIGGER sessions_fixed BEFORE UPDATE ON sessions
  WHEN NEW.id IS NOT OLD.id
    OR NEW.task_id IS NOT OLD.task_id
    OR NEW.agent IS NOT OLD.agent
    OR NEW.attended IS NOT OLD.attended
    OR NEW.started_by IS NOT OLD.started_by
    OR NEW.token_hash IS NOT OLD.token_hash
    OR NEW.started_at IS NOT OLD.started_at
    OR NEW.handoff IS NOT OLD.handoff
    OR OLD.ended_at IS NOT NULL
    OR (OLD.place IS NOT NULL AND NEW.place IS NOT OLD.place)
    OR (NEW.ended_unfinished IS NOT OLD.ended_unfinished AND NEW.ended_at IS NULL)
  BEGIN SELECT RAISE(ABORT, 'A session''s record is set when it starts. Only where it runs and its end can be added, once each.'); END;
  CREATE INDEX sessions_live ON sessions(task_id) WHERE ended_at IS NULL;
  CREATE INDEX sessions_by_start ON sessions(started_at);
  `,
  // 6: repeating tasks (Batch 4). A repeating task that is done keeps which
  // task came next, so finishing it again after it was brought back makes no
  // second one. It is set once, when the next one is made, and never changed.
  `
  ALTER TABLE tasks ADD COLUMN next_id INTEGER REFERENCES tasks(id);
  CREATE TRIGGER tasks_next_once BEFORE UPDATE ON tasks
  WHEN OLD.next_id IS NOT NULL AND NEW.next_id IS NOT OLD.next_id
  BEGIN SELECT RAISE(ABORT, 'Which task came next is set once and can''t be changed.'); END;
  `,
  // 7: security review, Batch 5 (W-7). A new session's record can't take a
  // token another record has. "INSERT OR REPLACE" would otherwise remove the
  // old record to make room (SQLite doesn't ask the rule against removing one
  // when it does that) and put a watched one in its place, under the token
  // the running session already holds.
  `
  CREATE TRIGGER sessions_token_once BEFORE INSERT ON sessions
  WHEN EXISTS (SELECT 1 FROM sessions WHERE token_hash = NEW.token_hash)
  BEGIN SELECT RAISE(ABORT, 'A session''s token can''t be given to another record.'); END;
  `,
  // 8: repeats that keep their day, and an undo that puts things back
  // (Batch 6). A monthly or yearly task's next one keeps the day of the
  // month it was given (repeat.ts, dayKept), so the 31st carried through a
  // short month is the 31st again after it. Null is the day it is on, which
  // is what every task already in the file keeps. And when the window undoes
  // a finish, the next one that finish made is taken back (dropped by the
  // app) if nobody touched it: then, and only then, the finished task's link
  // to it is cleared, so finishing it again makes a next one again.
  `
  ALTER TABLE tasks ADD COLUMN repeat_day INTEGER CHECK (repeat_day BETWEEN 1 AND 31);
  DROP TRIGGER IF EXISTS tasks_next_once;
  CREATE TRIGGER tasks_next_once BEFORE UPDATE ON tasks
  WHEN OLD.next_id IS NOT NULL AND NEW.next_id IS NOT OLD.next_id
    AND NOT (NEW.next_id IS NULL
             AND EXISTS (SELECT 1 FROM tasks n WHERE n.id = OLD.next_id AND n.status = 'dropped' AND n.finished_by_kind = 'app'))
  BEGIN SELECT RAISE(ABORT, 'Which task came next is set once and can''t be changed, unless undo took that one back.'); END;
  `,
  // 9: the tasks you have opened in the window (Batch 29), so a task an
  // agent added keeps its "New" mark until you open it, across restarts.
  // Only the window writes here (src/store/opened.ts); a task row and its
  // trail are left as they are. Every task already in the file counts as
  // opened, so the update marks none of them New.
  `
  CREATE TABLE opened (task_id INTEGER PRIMARY KEY REFERENCES tasks(id));
  INSERT INTO opened (task_id) SELECT id FROM tasks;
  `,
  // 10: reminders agents add to Apple Reminders (Batch 34; src/store/reminders.ts).
  // - waiting_reminders: one a run nobody watched added, until the person
  //   approves it (it goes to Reminders and the row goes) or dismisses it (the
  //   row goes; the window's Undo puts it back under the same number). Only a
  //   session nobody watched makes one, for the task it was started for.
  //   Its list, session, task and when it was made are set once.
  // - reminder_records: which session put which reminder straight into
  //   Reminders, so that session alone may change or delete it for 15
  //   minutes. No title, no note. Dropped once its 15 minutes are up.
  // - reminder_counts: how many reminders each session added, for the cap.
  //   No words. Dropped once the session has ended (or, for a session the
  //   person started themselves, a day after its last one).
  `
  CREATE TABLE waiting_reminders (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    role TEXT NOT NULL CHECK (role IN ('personal', 'shared')),
    list_id TEXT NOT NULL,
    title TEXT NOT NULL,
    note TEXT,
    day TEXT,
    time TEXT CHECK (time IS NULL OR day IS NOT NULL),
    session_id INTEGER NOT NULL REFERENCES sessions(id),
    task_id INTEGER NOT NULL REFERENCES tasks(id),
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    send_failure TEXT,
    sending_at TEXT
  );
  CREATE TRIGGER waiting_reminders_made BEFORE INSERT ON waiting_reminders
  WHEN NOT EXISTS (SELECT 1 FROM sessions s WHERE s.id = NEW.session_id AND s.attended = 0 AND s.task_id = NEW.task_id)
  BEGIN SELECT RAISE(ABORT, 'Only a session nobody watched makes a reminder that waits for your OK, for the task it was started for.'); END;
  CREATE TRIGGER waiting_reminders_fixed BEFORE UPDATE ON waiting_reminders
  WHEN NEW.id IS NOT OLD.id
    OR NEW.role IS NOT OLD.role
    OR NEW.list_id IS NOT OLD.list_id
    OR NEW.session_id IS NOT OLD.session_id
    OR NEW.task_id IS NOT OLD.task_id
    OR NEW.created_at IS NOT OLD.created_at
  BEGIN SELECT RAISE(ABORT, 'Where a waiting reminder came from, and its list, are set once.'); END;
  CREATE TABLE reminder_records (
    reminder_id TEXT NOT NULL,
    list_id TEXT NOT NULL,
    session_key TEXT NOT NULL,
    role TEXT NOT NULL CHECK (role IN ('personal', 'shared')),
    added_at TEXT NOT NULL,
    PRIMARY KEY (reminder_id, list_id)
  );
  CREATE TABLE reminder_counts (
    session_key TEXT PRIMARY KEY,
    added INTEGER NOT NULL CHECK (added >= 0),
    last_at TEXT NOT NULL
  );
  `,
  // 11: decisions, the calls only the person can make (Batch 36;
  // src/store/decisions.ts, and the window's door, src/store/decide.ts). Not
  // tasks: their own numbers (D-1), their own trail. The rules, kept here
  // whoever writes:
  // - Nothing is removed: not a decision, not a line of its trail, and no
  //   trail line is changed.
  // - Who asked, whether anyone watched, the session that asked, what it is
  //   for, the task it names and when it was asked are set once.
  // - A decision starts open, with no answer and no close. One a session
  //   nobody watched asked says so: a started session's record decides.
  // - Only the window answers (step 12 lets a session the person opened record
  //   an answer too). Once an agent has read the person's answer, it stands:
  //   the answer and its reading are set for good.
  // - A closed decision is closed for good.
  `
  CREATE TABLE decisions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    name_key TEXT NOT NULL,
    question TEXT NOT NULL,
    reason TEXT NOT NULL CHECK (reason IN ('spends_money', 'publishes_or_shares', 'deletes_data', 'loosens_guard', 'account_access',
      'voice_in_public', 'needs_time', 'breaks_rule', 'real_tradeoff')),
    reason_why TEXT NOT NULL,
    what_waits TEXT NOT NULL,
    options TEXT NOT NULL,
    pick INTEGER NOT NULL CHECK (pick BETWEEN 0 AND 2),
    pick_why TEXT NOT NULL,
    files TEXT NOT NULL DEFAULT '[]',
    task_id INTEGER REFERENCES tasks(id),
    asked_by_kind TEXT NOT NULL CHECK (asked_by_kind IN ('own session', 'started session')),
    asked_by_via TEXT,
    asked_by_session_id INTEGER REFERENCES sessions(id),
    asked_by_agent TEXT,
    asked_by_attended INTEGER,
    asker_key TEXT NOT NULL,
    unwatched INTEGER NOT NULL CHECK (unwatched IN (0, 1)),
    state TEXT NOT NULL CHECK (state IN ('open', 'answered', 'closed')),
    asked_at TEXT NOT NULL,
    words_at TEXT NOT NULL,
    touched_at TEXT NOT NULL,
    replaces INTEGER NOT NULL DEFAULT 0,
    answer_option INTEGER,
    answer_words TEXT,
    answer_at TEXT,
    answer_by_kind TEXT CHECK (answer_by_kind IS NULL OR answer_by_kind = 'you'),
    answer_by_via TEXT CHECK (answer_by_via IS NULL OR answer_by_via = 'window'),
    read_at TEXT,
    read_by_kind TEXT,
    read_by_via TEXT,
    read_by_session_id INTEGER REFERENCES sessions(id),
    read_by_agent TEXT,
    read_by_attended INTEGER,
    closed_at TEXT,
    closed_by_kind TEXT,
    closed_by_via TEXT,
    closed_by_session_id INTEGER REFERENCES sessions(id),
    closed_by_agent TEXT,
    closed_by_attended INTEGER,
    closed_how TEXT CHECK (closed_how IS NULL OR closed_how IN ('withdrawn', 'done')),
    closed_why TEXT
  );
  CREATE INDEX decisions_by_state ON decisions(state);
  CREATE INDEX decisions_by_name ON decisions(name_key);
  CREATE TABLE decision_trail (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    decision_id INTEGER NOT NULL REFERENCES decisions(id),
    at TEXT NOT NULL,
    by_kind TEXT NOT NULL CHECK (by_kind IN ('you', 'own session', 'started session', 'app')),
    by_via TEXT,
    by_session_id INTEGER REFERENCES sessions(id),
    by_agent TEXT,
    by_attended INTEGER,
    kind TEXT NOT NULL,
    text TEXT NOT NULL
  );
  CREATE INDEX decision_trail_by_decision ON decision_trail(decision_id, id);

  CREATE TRIGGER decision_trail_no_change BEFORE UPDATE ON decision_trail
  BEGIN SELECT RAISE(ABORT, 'A decision''s trail line can''t be changed: the trail only grows.'); END;
  CREATE TRIGGER decision_trail_no_remove BEFORE DELETE ON decision_trail
  BEGIN SELECT RAISE(ABORT, 'A decision''s trail line can''t be removed: the trail only grows.'); END;
  CREATE TRIGGER decision_trail_no_replace BEFORE INSERT ON decision_trail
  WHEN NEW.id IS NOT NULL AND EXISTS (SELECT 1 FROM decision_trail WHERE id = NEW.id)
  BEGIN SELECT RAISE(ABORT, 'A decision''s trail line can''t be written over: the trail only grows.'); END;

  CREATE TRIGGER decisions_no_remove BEFORE DELETE ON decisions
  BEGIN SELECT RAISE(ABORT, 'A decision can''t be removed. Withdraw it instead: it stays, closed.'); END;
  CREATE TRIGGER decisions_no_replace BEFORE INSERT ON decisions
  WHEN NEW.id IS NOT NULL AND EXISTS (SELECT 1 FROM decisions WHERE id = NEW.id)
  BEGIN SELECT RAISE(ABORT, 'A decision can''t be written over.'); END;
  CREATE TRIGGER decisions_made BEFORE INSERT ON decisions
  WHEN NEW.state IS NOT 'open'
    OR NEW.answer_at IS NOT NULL OR NEW.answer_option IS NOT NULL OR NEW.answer_words IS NOT NULL
    OR NEW.read_at IS NOT NULL OR NEW.closed_at IS NOT NULL
    OR (NEW.asked_by_kind IS 'started session' AND (
         NEW.asked_by_session_id IS NULL
         OR NEW.asked_by_attended IS NOT (SELECT attended FROM sessions WHERE id = NEW.asked_by_session_id)
         OR (NEW.asked_by_attended IS 0 AND NEW.unwatched IS NOT 1)))
  BEGIN SELECT RAISE(ABORT, 'A decision starts open, with no answer, and one a session nobody watched asked says so.'); END;
  CREATE TRIGGER decisions_asker_fixed BEFORE UPDATE ON decisions
  WHEN NEW.id IS NOT OLD.id
    OR NEW.name IS NOT OLD.name
    OR NEW.name_key IS NOT OLD.name_key
    OR NEW.task_id IS NOT OLD.task_id
    OR NEW.asked_by_kind IS NOT OLD.asked_by_kind
    OR NEW.asked_by_via IS NOT OLD.asked_by_via
    OR NEW.asked_by_session_id IS NOT OLD.asked_by_session_id
    OR NEW.asked_by_agent IS NOT OLD.asked_by_agent
    OR NEW.asked_by_attended IS NOT OLD.asked_by_attended
    OR NEW.asker_key IS NOT OLD.asker_key
    OR NEW.unwatched IS NOT OLD.unwatched
    OR NEW.asked_at IS NOT OLD.asked_at
  BEGIN SELECT RAISE(ABORT, 'Who asked a decision, what it is for and its task are set once and can''t be changed.'); END;
  CREATE TRIGGER decisions_answer_stands BEFORE UPDATE ON decisions
  WHEN OLD.read_at IS NOT NULL AND (
         NEW.read_at IS NOT OLD.read_at OR NEW.read_by_kind IS NOT OLD.read_by_kind OR NEW.read_by_session_id IS NOT OLD.read_by_session_id
         OR NEW.answer_option IS NOT OLD.answer_option OR NEW.answer_words IS NOT OLD.answer_words
         OR NEW.answer_at IS NOT OLD.answer_at)
  BEGIN SELECT RAISE(ABORT, 'Once an agent has read the answer, it stands.'); END;
  CREATE TRIGGER decisions_closed_stays BEFORE UPDATE ON decisions
  WHEN OLD.state IS 'closed'
  BEGIN SELECT RAISE(ABORT, 'A closed decision stays as it is.'); END;
  `,
  // 12: the person's answer through a session they opened (Batch 37;
  // src/store/answer-session.ts).
  // - An answer is the person's, from the window (answer_by_via 'window') or
  //   recorded through a session (answer_through 'session', answer_by_via
  //   empty, and the key of the connector process that recorded it).
  // - Through a session: never for "Deletes your data", "Loosens a guard" or
  //   "New access to your accounts", never by the process that asked it,
  //   and never by one that replaced or confirmed it (its trail lines keep
  //   that process's key from now on).
  // - Once an agent has read the answer, how it came stands too.
  `
  ALTER TABLE decisions ADD COLUMN answer_through TEXT CHECK (answer_through IS NULL OR answer_through = 'session');
  ALTER TABLE decisions ADD COLUMN answer_key TEXT;
  ALTER TABLE decision_trail ADD COLUMN by_key TEXT;

  CREATE TRIGGER decisions_answer_how BEFORE UPDATE ON decisions
  WHEN NEW.answer_at IS NOT NULL AND NOT (
         (NEW.answer_by_via IS 'window' AND NEW.answer_through IS NULL AND NEW.answer_key IS NULL)
         OR (NEW.answer_by_via IS NULL AND NEW.answer_through IS 'session' AND NEW.answer_key IS NOT NULL
             AND NEW.reason NOT IN ('deletes_data', 'loosens_guard', 'account_access')
             AND NEW.answer_key IS NOT NEW.asker_key
             AND NOT EXISTS (SELECT 1 FROM decision_trail WHERE decision_id = NEW.id AND by_key = NEW.answer_key
                               AND kind IN ('asked', 'replaced', 'confirmed'))))
  BEGIN SELECT RAISE(ABORT, 'An answer comes from the window, or through a session that may record it.'); END;
  CREATE TRIGGER decisions_answer_how_stands BEFORE UPDATE ON decisions
  WHEN OLD.read_at IS NOT NULL AND (NEW.answer_through IS NOT OLD.answer_through OR NEW.answer_key IS NOT OLD.answer_key
         OR NEW.answer_by_via IS NOT OLD.answer_by_via)
  BEGIN SELECT RAISE(ABORT, 'Once an agent has read the answer, it stands.'); END;
  `,
];

/** The version this code writes. */
export const CURRENT_VERSION = SCHEMA_STEPS.length;

const newerFile = (file: string) =>
  new StoreError("newer_file", `${file} was written by a newer version of the app. It was left as it is. Update the app to use it.`);

const newerSinceOpened = () =>
  new StoreError(
    "newer_file",
    `Your tasks file was updated by a newer ${APP_NAME} after this program opened it, so nothing was changed. Start this session or program again.`,
  );

/**
 * The seal (Batch 19). When the tasks move to a new folder, the old file's
 * version is set to this plus the version it had, in one write, before it
 * is copied. Every write already reads the version under the lock and
 * refuses a file newer than its own (M-8), so a program left open on the
 * old file (an old connector, say) changes nothing there from then on, and
 * says so. This code knows the seal for what it is, and says the tasks
 * moved. Nothing here ever follows the move or takes the seal off.
 */
export const SEALED = 1_000_000_000;

/** Whether a file's version is the seal's: the file was left behind when the tasks moved. */
export const sealedVersion = (version: number) => version >= SEALED;

/** What a program on a sealed file is told. `folder` when it is known. */
export const movedWords = (folder?: string) =>
  `Your tasks moved to a new folder when ${APP_NAME} was updated, and this program still uses the old one${folder ? ` (${folder})` : ""}, so nothing was changed. Start this session or program again.`;

const moved = (folder?: string) => new StoreError("newer_file", movedWords(folder));

/**
 * Whether the tasks file at `file` was sealed when the tasks moved. Only
 * reads: a file that isn't there is not sealed, and nothing is made. A file
 * that can't be read as a database isn't known to be sealed: false, and
 * whoever opens it next says what is wrong with it.
 */
export function sealedFile(file: string): boolean {
  if (!existsSync(file)) return false;
  let db: DatabaseSync;
  try {
    db = new DatabaseSync(file, { timeout: DEFAULT_BUSY_TIMEOUT_MS });
  } catch {
    return false;
  }
  try {
    return sealedVersion(fileVersion(db));
  } catch {
    return false;
  } finally {
    db.close();
  }
}

/** The file's layout version. */
export function fileVersion(db: DatabaseSync): number {
  const row = db.prepare("PRAGMA user_version").get() as { user_version: number } | undefined;
  return row?.user_version ?? 0;
}

/** Whether an error is SQLite saying the file stayed locked past the wait. */
export function isBusy(e: unknown): boolean {
  const code = (e as { errcode?: unknown } | null)?.errcode;
  return typeof code === "number" && ((code & 0xff) === 5 || (code & 0xff) === 6);
}

/** Runs `fn`, turning "the file stayed locked" into StoreError "busy". */
export function waitingTurn<T>(fn: () => T): T {
  try {
    return fn();
  } catch (e) {
    if (isBusy(e)) throw new StoreError("busy", "Your tasks file stayed busy in another program for too long. Try again in a moment.");
    throw e;
  }
}

/**
 * One change: BEGIN IMMEDIATE takes the write lock first (waiting its turn
 * if another program has it), so the reads inside see the latest state and
 * nothing can slip in between. All of `fn` happens, or none of it.
 *
 * A program stays open for a long time (the window, a connector, a pane's
 * program), and a newer app may move the file on meanwhile. So each change
 * reads the file's version first, under the lock, and writes nothing to a
 * newer file (M-8).
 */
export function immediate<T>(db: DatabaseSync, fn: () => T): T {
  return waitingTurn(() => {
    db.exec("BEGIN IMMEDIATE");
    try {
      const version = fileVersion(db);
      if (sealedVersion(version)) throw moved();
      if (version > CURRENT_VERSION) throw newerSinceOpened();
      const result = fn();
      db.exec("COMMIT");
      return result;
    } catch (e) {
      if (db.isTransaction) db.exec("ROLLBACK");
      throw e;
    }
  });
}

/**
 * Applies the steps a file is missing, up to `target`, in one transaction.
 * Exported for tests.
 *
 * A step that makes a table again (step 3) needs SQLite to leave the links
 * between tables unchecked while it runs, and SQLite only switches that
 * outside a transaction. So it is switched off around the transaction, every
 * link is checked before it commits (a broken one undoes the whole upgrade),
 * and it is switched back as it was.
 */
export function upgrade(db: DatabaseSync, file: string, target = CURRENT_VERSION): void {
  const linksChecked = (db.prepare("PRAGMA foreign_keys").get() as { foreign_keys: number }).foreign_keys === 1;
  db.exec("PRAGMA foreign_keys = OFF");
  try {
    immediate(db, () => {
      // Read again under the lock: another program may have upgraded it meanwhile (immediate refuses a newer one).
      const version = fileVersion(db);
      if (version >= target) return;
      for (let step = version; step < target; step++) db.exec(SCHEMA_STEPS[step]!);
      if (db.prepare("PRAGMA foreign_key_check").all().length > 0) {
        throw new StoreError("invalid", `${file} has tasks, trail lines or sessions that point at nothing, so it was left as it was.`);
      }
      db.exec(`PRAGMA user_version = ${target}`);
    });
  } finally {
    if (linksChecked) db.exec("PRAGMA foreign_keys = ON");
  }
}

/** The rules (triggers) in a file: each one's name, and the statement that made it. */
function rulesIn(db: DatabaseSync): Map<string, string> {
  const rows = db.prepare("SELECT name, sql FROM sqlite_master WHERE type = 'trigger'").all() as { name: string; sql: string }[];
  return new Map(rows.map((r) => [r.name, r.sql]));
}

let ownRules: Map<string, string> | null = null;

/**
 * The rules a file at this version holds, worked out once from a new file in
 * memory made by the same steps every file is made by.
 */
function appRules(): Map<string, string> {
  if (ownRules === null) {
    const fresh = new DatabaseSync(":memory:", { enableForeignKeyConstraints: false });
    try {
      for (const step of SCHEMA_STEPS) fresh.exec(step);
      ownRules = rulesIn(fresh);
    } finally {
      fresh.close();
    }
  }
  return ownRules;
}

/** The rules that differ from the app's own: some missing or changed, or some it doesn't know. */
function rulesDiffer(db: DatabaseSync): boolean {
  const own = appRules();
  const file = rulesIn(db);
  return file.size !== own.size || [...file].some(([name, sql]) => own.get(name) !== sql);
}

/**
 * Makes the file's rules the app's own again, if another program changed
 * them (security review W-9): a rule that is missing or was changed is put
 * back, and one the app doesn't know is removed. When they are as they
 * should be, as on every usual open, this only reads. A change is one short
 * write that waits its turn, and touches only the rules: no task, trail line
 * or session record.
 */
function keepRules(db: DatabaseSync): void {
  if (!waitingTurn(() => rulesDiffer(db))) return;
  immediate(db, () => {
    // Read again under the lock: another program may have put them back, or upgraded the file, meanwhile (immediate refuses a newer one).
    if (fileVersion(db) < CURRENT_VERSION || !rulesDiffer(db)) return;
    const own = appRules();
    const found = rulesIn(db);
    // Removed first: a rule's name ignores capitals, so a stranger's "Trail_No_Change" would block the app's own.
    for (const [name, sql] of found) {
      if (own.get(name) !== sql) db.exec(`DROP TRIGGER "${name.replaceAll('"', '""')}"`);
    }
    for (const [name, sql] of own) {
      if (found.get(name) !== sql) db.exec(sql);
    }
  });
}

const pause = new Int32Array(new SharedArrayBuffer(4));

const NO_WAL = "Your tasks file is on a disk that can't share it between programs, such as a network disk. Keep your tasks on the Mac's own disk.";

/**
 * Puts the file in WAL mode (writers wait for each other, readers never
 * wait), once, when it is new. SQLite doesn't wait its turn for this switch:
 * when several programs open a new file at the same moment, all but one are
 * told at once that it is locked. So this tries again, with short pauses,
 * until the usual wait runs out. Exported for tests.
 */
export function useWal(db: DatabaseSync, busyTimeoutMs: number): void {
  const giveUp = Date.now() + busyTimeoutMs;
  waitingTurn(() => {
    while ((db.prepare("PRAGMA journal_mode").get() as { journal_mode: string }).journal_mode !== "wal") {
      let answer: string;
      try {
        answer = (db.prepare("PRAGMA journal_mode = WAL").get() as { journal_mode: string }).journal_mode;
      } catch (e) {
        if (!isBusy(e) || Date.now() >= giveUp) throw e;
        Atomics.wait(pause, 0, 0, 5 + Math.random() * 20);
        continue;
      }
      // SQLite says no without an error only when the disk can't share
      // memory between programs (a network disk, say). Waiting won't change
      // that, so it stops here instead of trying for good (B23-2).
      if (answer !== "wal") throw new StoreError("invalid", NO_WAL);
    }
  });
}

/**
 * Writes a whole copy of the open file to `target`, making its folder
 * (readable by your user only) if missing. SQLite writes it while others
 * keep using the file (VACUUM INTO), under a temporary name, private to your
 * user, renamed only once it is complete: a program stopped half way leaves
 * a .partial file, never half a copy under the real name. `keep` is given
 * the finished copy's layout version, and a copy it turns down is removed.
 * True when the copy was kept. The daily copy (copies.ts) and the copy
 * before an update both use this.
 */
export function writeCopy(db: DatabaseSync, target: string, keep: (version: number) => boolean = () => true): boolean {
  const folder = dirname(target);
  if (!existsSync(folder)) mkdirSync(folder, { recursive: true, mode: 0o700 });
  const partial = `${target}.${process.pid}.partial`;
  rmSync(partial, { force: true });
  try {
    waitingTurn(() => db.prepare("VACUUM INTO ?").run(partial));
    chmodSync(partial, 0o600);
    if (!keep(headerVersion(partial))) return false;
    renameSync(partial, target);
    return true;
  } finally {
    rmSync(partial, { force: true });
  }
}

/** A closed SQLite file's layout version, read from its header (4 bytes at 60), without opening it. */
function headerVersion(path: string): number {
  const header = Buffer.alloc(64);
  const fd = openSync(path, "r");
  try {
    if (readSync(fd, header, 0, 64, 0) < 64) return 0;
  } finally {
    closeSync(fd);
  }
  return header.readUInt32BE(60);
}

/**
 * The copy made just before an update changes the file's layout (B23-3), in
 * the daily copies' folder. One file, replaced at each such update (unless
 * it is already at the layout being upgraded: see copyBeforeUpdate), so it
 * never grows past one. Its name is not a daily copy's, so the daily
 * clean-up never counts or removes it. Doctor names it on its copies line
 * when it is there (Batch 27).
 */
export const BEFORE_UPDATE_COPY = "tasks-before-update.db";

/**
 * Where the daily copies go in a data folder, and the copy before an update
 * with them. The one place this is written: index.ts passes it on.
 */
export const copiesFolder = (folder: string) => join(folder, "copies");

/** What you are told when the copy before an update can't be made. */
const noCopyWords = (folder: string) => {
  const what =
    existsSync(folder) && !statSync(folder).isDirectory()
      ? `${folder} is a file, so the copy can't go there. Move that file away`
      : `Make room on the disk, and check that you can write in ${folder}`;
  return `${APP_NAME} keeps a copy of your tasks before an update changes their file, and it couldn't make one, so your tasks were left as they were. ${what}, then try again.`;
};

/** A finished copy's layout version, or null when it is missing or isn't a whole SQLite file. */
function copyVersion(path: string): number | null {
  try {
    const header = Buffer.alloc(64);
    const fd = openSync(path, "r");
    try {
      if (readSync(fd, header, 0, 64, 0) < 64) return null;
    } finally {
      closeSync(fd);
    }
    if (header.toString("latin1", 0, 16) !== "SQLite format 3\0") return null;
    return header.readUInt32BE(60) || null;
  } catch {
    return null;
  }
}

/** Whether an error is SQLite saying the file is damaged or isn't a tasks file at all. */
function isDamaged(e: unknown): boolean {
  const code = (e as { errcode?: unknown } | null)?.errcode;
  return typeof code === "number" && ((code & 0xff) === 11 || (code & 0xff) === 26);
}

/**
 * Writes the copy before an update: the file as it is now, at its old
 * layout `version`. A copy already there at that same layout is kept: it is
 * the file as it was before the last update, and the file being opened now
 * is most likely a day's copy you went back to, which an update must not
 * write over. It is replaced only when its layout differs, or it is missing
 * or unreadable. If the copy can't be written, nothing is upgraded and you
 * are told why; a damaged file is refused as any file that can't be opened.
 * Another program may upgrade the file between this program's look at its
 * version and its copy: a copy already at the current layout is not the
 * file as it was, so it never replaces the one already there. Exported for
 * tests.
 */
export function copyBeforeUpdate(db: DatabaseSync, file: string, version: number): void {
  const folder = copiesFolder(dirname(file));
  const target = join(folder, BEFORE_UPDATE_COPY);
  if (copyVersion(target) === version) return;
  try {
    writeCopy(db, target, (copied) => copied < CURRENT_VERSION);
  } catch (e) {
    if (e instanceof StoreError) throw e; // Busy: it says to try again in a moment.
    if (isDamaged(e)) throw e; // Not the copy's fault: refused as before, as a file that can't be opened.
    throw new StoreError("invalid", noCopyWords(folder));
  }
}

/**
 * Opens the file, making its folder (readable by your user only) and
 * the file itself if missing, upgrading an older file (after a copy of it
 * as it was), and putting back the rules if another program changed them. A file from a newer version is
 * refused before anything is written to it.
 */
export function openDatabase(file: string, busyTimeoutMs = DEFAULT_BUSY_TIMEOUT_MS): DatabaseSync {
  if (!Number.isFinite(busyTimeoutMs) || busyTimeoutMs < 0) {
    throw new StoreError("invalid", "The wait for a busy file must be zero or more milliseconds.");
  }
  const folder = dirname(file);
  if (!existsSync(folder)) mkdirSync(folder, { recursive: true, mode: 0o700 });
  // Made empty here so it is private from the start; SQLite gives its side
  // files (-wal, -shm) the same mode. "a" never empties an existing file.
  if (!existsSync(file)) closeSync(openSync(file, "a", 0o600));
  const db = waitingTurn(() => new DatabaseSync(file, { timeout: Math.round(busyTimeoutMs), enableForeignKeyConstraints: true }));
  try {
    const version = waitingTurn(() => fileVersion(db));
    if (sealedVersion(version)) throw moved(folder);
    if (version > CURRENT_VERSION) throw newerFile(file);
    chmodSync(file, 0o600);
    useWal(db, busyTimeoutMs);
    if (version > 0 && version < CURRENT_VERSION) copyBeforeUpdate(db, file, version);
    if (version < CURRENT_VERSION) upgrade(db, file);
    keepRules(db);
    return db;
  } catch (e) {
    db.close();
    throw e;
  }
}

/**
 * A session nobody is watching writes on the trail only so many times:
 * trail lines, changes, starts, drops, the tasks it made and the reminders
 * it added or changed, together. The trail only grows and the window loads a
 * task's whole trail, so without this one run could grow it without end
 * (security retest R-6). Finishing its task or handing it back has a few
 * lines kept past the limit, so a run that reached it can still end cleanly;
 * not more, since a task that is open can be handed back again and again.
 * Counted under the lock (call it inside `immediate`), on the only tasks
 * such a session can write on: its own and the ones it made.
 */
export function withinRunLimit(db: DatabaseSync, actor: Actor, ending: boolean): void {
  if (actor.kind !== "started session" || actor.session.attended) return;
  const { unwatchedLines, unwatchedEnding } = LIMITS;
  const written = db
    .prepare(
      `SELECT count(*) AS n FROM trail
       WHERE task_id IN (SELECT ? UNION ALL SELECT id FROM tasks WHERE origin_session_id = ?) AND by_session_id = ?`,
    )
    .get(actor.session.taskId, actor.session.id, actor.session.id) as { n: number };
  if (written.n < unwatchedLines + (ending ? unwatchedEnding : 0)) return;
  throw new StoreError(
    "not_allowed",
    ending
      ? `A session nobody is watching can write on the trail at most ${unwatchedLines} times, and ${unwatchedEnding} more to finish its task or hand it back, and this one has used them all. Nothing more can be written from this session.`
      : `A session nobody is watching can write on the trail at most ${unwatchedLines} times (trail lines, changes and the rest, together), and this one has. Hand your task back now, with what is left to do, or finish it if it is done.`,
  );
}

/** How long a session may change or delete a reminder it added, in milliseconds. */
export const REMINDER_WINDOW_MS = REMINDER_WINDOW_MINUTES * 60_000;

/** How long the count of a session the person started themselves is kept after its last reminder. */
export const OWN_COUNT_KEPT_MS = 24 * 60 * 60_000;

/**
 * Drops what Brega no longer needs to know about reminders at `now` (the
 * store's clock): each short record of who added which reminder once its 15
 * minutes are up (or if it reads as added later than now: the clock went
 * back, so it fails closed), and each session's count once that session has
 * ended (a day after its last reminder, for a session the person started
 * themselves, whose end Brega can't see). Writes only when there is something
 * to drop. Call it outside a transaction: it takes its own turn.
 */
export function sweepReminders(db: DatabaseSync, now: Moment): void {
  const cutoff = new Date(Date.parse(now) - REMINDER_WINDOW_MS).toISOString();
  const ownCutoff = new Date(Date.parse(now) - OWN_COUNT_KEPT_MS).toISOString();
  const RECORDS = "FROM reminder_records WHERE added_at <= ? OR added_at > ?";
  const COUNTS = `FROM reminder_counts WHERE (session_key LIKE 'P-%' AND last_at <= ?)
    OR (session_key LIKE 'S-%' AND CAST(substr(session_key, 3) AS INTEGER) IN (SELECT id FROM sessions WHERE ended_at IS NOT NULL))`;
  const any = () =>
    db.prepare(`SELECT 1 ${RECORDS} LIMIT 1`).get(cutoff, now) !== undefined || db.prepare(`SELECT 1 ${COUNTS} LIMIT 1`).get(ownCutoff) !== undefined;
  if (!waitingTurn(any)) return;
  immediate(db, () => {
    db.prepare(`DELETE ${RECORDS}`).run(cutoff, now);
    db.prepare(`DELETE ${COUNTS}`).run(ownCutoff);
  });
}

// Rows and the shapes the rest of the code uses.

interface TaskRow {
  id: number;
  title: string;
  notes: string;
  defer_day: string | null;
  due_day: string | null;
  repeat_every: RepeatRule["every"] | null;
  repeat_interval: number | null;
  repeat_weekdays: string | null;
  who: string | null;
  suggested_agent: string | null;
  status: Task["status"];
  position: number;
  handoff_at: string | null;
  handoff_tries: number;
  waiting_for_ok: number;
  approved_at: string | null;
  origin_kind: By["kind"];
  origin_via: By["via"];
  origin_session_id: number | null;
  origin_agent: string | null;
  origin_attended: number | null;
  created_at: string;
  updated_at: string;
  finished_at: string | null;
  finished_by_kind: By["kind"] | null;
  finished_by_via: By["via"];
  finished_by_session_id: number | null;
  finished_by_agent: string | null;
  finished_by_attended: number | null;
  to_review: number;
  next_id: number | null;
  repeat_day: number | null;
}

interface TrailRow {
  id: number;
  task_id: number;
  at: string;
  by_kind: By["kind"];
  by_via: By["via"];
  by_session_id: number | null;
  by_agent: string | null;
  by_attended: number | null;
  kind: TrailKind;
  text: string;
}

const flag = (n: number | null) => (n === null ? null : n === 1);

/** Every task query starts with this, so `t` is the task. */
export const TASK_SELECT = "SELECT t.* FROM tasks t";

/** How a repeat rule's weekdays are kept in their column: "mon,thu". */
export const weekdaysColumn = (rule: RepeatRule | null) => (rule?.weekdays ? rule.weekdays.join(",") : null);

export function taskFromRow(row: unknown): Task {
  const r = row as TaskRow;
  return {
    id: r.id,
    ref: taskRef(r.id),
    title: r.title,
    notes: r.notes,
    deferUntil: r.defer_day,
    due: r.due_day,
    repeat:
      r.repeat_every === null
        ? null
        : { every: r.repeat_every, interval: r.repeat_interval ?? 1, weekdays: r.repeat_weekdays ? (r.repeat_weekdays.split(",") as Weekday[]) : null },
    who: r.who,
    suggestedAgent: r.suggested_agent,
    status: r.status,
    handoffAt: r.handoff_at,
    handoffTries: r.handoff_tries,
    waitingForOk: r.waiting_for_ok === 1,
    approvedAt: r.approved_at,
    origin: {
      kind: r.origin_kind,
      via: r.origin_via,
      sessionId: r.origin_session_id,
      agent: r.origin_agent,
      attended: flag(r.origin_attended),
    },
    createdAt: r.created_at,
    updatedAt: r.updated_at,
    finishedAt: r.finished_at,
    finishedBy:
      r.finished_by_kind === null
        ? null
        : {
            kind: r.finished_by_kind,
            via: r.finished_by_via,
            sessionId: r.finished_by_session_id,
            agent: r.finished_by_agent,
            attended: flag(r.finished_by_attended),
          },
    toReview: r.to_review === 1,
    position: r.position,
  };
}

export function trailFromRow(row: unknown): TrailEntry {
  const r = row as TrailRow;
  return {
    id: r.id,
    taskId: r.task_id,
    at: r.at,
    by: { kind: r.by_kind, via: r.by_via, sessionId: r.by_session_id, agent: r.by_agent, attended: flag(r.by_attended) },
    kind: r.kind,
    text: r.text,
  };
}

/** The task, or StoreError "not_found". */
export function readTask(db: DatabaseSync, id: TaskId): Task {
  if (!Number.isSafeInteger(id) || id < 1) throw new StoreError("not_found", `There is no task ${String(id)}.`);
  const row = db.prepare(`${TASK_SELECT} WHERE t.id = ?`).get(id);
  if (!row) throw new StoreError("not_found", `There is no task ${taskRef(id)}.`);
  return taskFromRow(row);
}

/** Adds a line to a task's trail. The only way lines are written. */
export function addTrail(db: DatabaseSync, taskId: TaskId, at: string, by: By, kind: TrailKind, text: string): TrailEntry {
  const attended = by.attended === null ? null : by.attended ? 1 : 0;
  const { lastInsertRowid } = db
    .prepare(
      `INSERT INTO trail (task_id, at, by_kind, by_via, by_session_id, by_agent, by_attended, kind, text)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(taskId, at, by.kind, by.via, by.sessionId, by.agent, attended, kind, text);
  return trailFromRow(db.prepare("SELECT * FROM trail WHERE id = ?").get(lastInsertRowid));
}

/**
 * Throws if access.ts refuses: "waiting_for_ok" when it is the task's
 * waiting mark that blocks it, "not_allowed" otherwise.
 */
export function checkAccess(actor: Actor, action: Action, task: Task): void {
  const why = refusal(actor, action, task);
  if (why === null) return;
  const code = !ONLY_YOU.includes(action) && task.waitingForOk && inScope(actor, task) ? "waiting_for_ok" : "not_allowed";
  throw new StoreError(code, why);
}
