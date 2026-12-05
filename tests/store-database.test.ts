// The file itself: the database refuses to break the rules even to plain
// SQL, the file is private, older files are upgraded and newer ones left
// alone, and several programs can write to it at once.
import test, { type TestContext } from "node:test";
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { chmodSync, existsSync, readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { DatabaseSync } from "node:sqlite";
import { pathToFileURL } from "node:url";
import { CURRENT_VERSION, fileVersion, upgrade } from "../src/store/db.ts";
import { dataFolder, openDefaultStore, openStore, StoreError } from "../src/store/index.ts";
import { childEnv, scratchFolder } from "./helpers/scratch.ts";
import { app, asSession, cli, scratchStore, window } from "./helpers/store-setup.ts";
import { snapshot } from "./helpers/connector-client.ts";

const mode = (path: string) => statSync(path).mode & 0o777;

/** A store with one task of each kind, and the same file open as plain SQL. */
function storeWithRaw(t: TestContext) {
  const { store, folder } = scratchStore(t);
  const plain = store.addTask(window, { title: "Plain", due: "2026-12-01" });
  const holder = store.addTask(window, { title: "Read the inbox" });
  const unwatched = store.startSession(app("hand-off"), holder.id, "claude").session;
  const waiting = store.addTask(asSession(unwatched), { title: "Wire money" });
  const raw = new DatabaseSync(store.file);
  t.after(() => raw.close());
  return { store, raw, folder, plain, waiting, unwatched };
}

test("the database refuses to change or remove a trail line, even to plain SQL", (t) => {
  const { store, raw, plain } = storeWithRaw(t);
  const trailOnly = /the trail only grows/;
  assert.throws(() => raw.exec("UPDATE trail SET text = 'edited' WHERE id = 1"), trailOnly);
  assert.throws(() => raw.exec("UPDATE trail SET by_kind = 'app'"), trailOnly);
  assert.throws(() => raw.exec("DELETE FROM trail WHERE id = 1"), trailOnly);
  assert.throws(
    () => raw.exec("INSERT OR REPLACE INTO trail (id, task_id, at, by_kind, kind, text) VALUES (1, 1, 'x', 'you', 'note', 'forged')"),
    trailOnly,
  );
  assert.equal(store.trail(window, plain.id)[0]!.text, "Made this task.");
});

test("the database refuses to remove a task or a session's record, or to write over one", (t) => {
  const { raw } = storeWithRaw(t);
  assert.throws(() => raw.exec("DELETE FROM tasks WHERE id = 1"), /can't be removed for good/);
  assert.throws(() => raw.exec("DELETE FROM tasks"), /can't be removed for good/);
  assert.throws(() => raw.exec("DELETE FROM sessions"), /record can't be removed/);
  assert.throws(
    () => raw.exec("INSERT OR REPLACE INTO tasks (id, title, status, origin_kind, created_at, updated_at) VALUES (1, 'x', 'open', 'you', 'x', 'x')"),
    /can't be written over/,
  );
  assert.throws(
    () => raw.exec("INSERT OR REPLACE INTO sessions (id, task_id, agent, attended, started_by, token_hash, started_at) VALUES (1, 1, 'x', 0, 'app', 'h', 'x')"),
    /can't be written over/,
  );
  assert.equal(raw.prepare("SELECT count(*) AS n FROM tasks").get()!.n, 3);
});

test("the database refuses to change where a task came from", (t) => {
  const { raw, waiting } = storeWithRaw(t);
  for (const set of [
    "origin_kind = 'you'",
    "origin_via = 'window'",
    "origin_session_id = NULL",
    "origin_agent = 'writer'",
    "origin_attended = 1",
    "created_at = '2020-01-01T00:00:00.000Z'",
    "id = 99",
  ]) {
    assert.throws(() => raw.exec(`UPDATE tasks SET ${set} WHERE id = ${waiting.id}`), /set once and can't be changed/, set);
  }
  raw.exec("UPDATE tasks SET title = 'Plain title change' WHERE id = 1"); // Ordinary parts can change.
});

test("the database lets the waiting-for-OK mark be cleared only by approving, and never set again", (t) => {
  const { raw, plain, waiting, unwatched } = storeWithRaw(t);
  const onlyApproving = /cleared only by approving/;
  assert.throws(() => raw.exec(`UPDATE tasks SET waiting_for_ok = 1 WHERE id = ${plain.id}`), onlyApproving);
  assert.throws(() => raw.exec(`UPDATE tasks SET waiting_for_ok = 0 WHERE id = ${waiting.id}`), onlyApproving);
  assert.throws(() => raw.exec(`UPDATE tasks SET approved_at = 'x' WHERE id = ${waiting.id}`), onlyApproving);
  assert.throws(() => raw.exec(`UPDATE tasks SET approved_at = 'x' WHERE id = ${plain.id}`), onlyApproving);

  // A task made by a session nobody watched can't be made without the mark, or already approved.
  const insert = (attended: number, waitingForOk: number, approvedAt = "NULL") =>
    raw.exec(
      `INSERT INTO tasks (title, status, waiting_for_ok, approved_at, origin_kind, origin_via, origin_session_id, origin_agent, origin_attended, created_at, updated_at)
       VALUES ('Forged', 'open', ${waitingForOk}, ${approvedAt}, 'started session', 'connector', ${unwatched.id}, 'claude', ${attended}, 'x', 'x')`,
    );
  assert.throws(() => insert(0, 0), /must wait for your OK/);
  assert.throws(() => insert(1, 0), /must wait for your OK/); // Claiming the session was watched.
  assert.throws(() => insert(0, 1, "'x'"), /must wait for your OK/);
  assert.throws(
    () => raw.exec("INSERT INTO tasks (title, status, approved_at, origin_kind, created_at, updated_at) VALUES ('x', 'open', 'x', 'you', 'x', 'x')"),
    /must wait for your OK/,
  );

  // Approving is the one change allowed, and only once.
  raw.exec(`UPDATE tasks SET waiting_for_ok = 0, approved_at = 'x' WHERE id = ${waiting.id}`);
  assert.throws(() => raw.exec(`UPDATE tasks SET waiting_for_ok = 1, approved_at = NULL WHERE id = ${waiting.id}`), onlyApproving);
  assert.throws(() => raw.exec(`UPDATE tasks SET approved_at = 'y' WHERE id = ${waiting.id}`), onlyApproving);
});

test("the database refuses to change a session's record, except to add where it runs and its end, once each", (t) => {
  const { raw, unwatched } = storeWithRaw(t);
  const fixed = /Only where it runs and its end can be added, once each/;
  for (const set of ["attended = 1", "started_by = 'window'", "agent = 'writer'", "task_id = 1", "token_hash = 'x'", "started_at = 'x'", "handoff = 1", "ended_unfinished = 1"]) {
    assert.throws(() => raw.exec(`UPDATE sessions SET ${set} WHERE id = ${unwatched.id}`), fixed, set);
  }
  assert.throws(
    () => raw.exec("INSERT INTO sessions (task_id, agent, attended, started_by, token_hash, started_at) VALUES (1, 'x', 1, 'app', 'h2', 'x')"),
    /Only a session started from the window counts as watched/,
  );
  raw.exec(`UPDATE sessions SET place = 'block:1' WHERE id = ${unwatched.id}`);
  assert.throws(() => raw.exec(`UPDATE sessions SET place = 'block:2' WHERE id = ${unwatched.id}`), fixed);
  assert.throws(() => raw.exec(`UPDATE sessions SET place = NULL WHERE id = ${unwatched.id}`), fixed);
  raw.exec(`UPDATE sessions SET ended_at = 'x', ended_unfinished = 0 WHERE id = ${unwatched.id}`);
  assert.throws(() => raw.exec(`UPDATE sessions SET ended_at = 'y' WHERE id = ${unwatched.id}`), fixed);
  assert.throws(() => raw.exec(`UPDATE sessions SET ended_unfinished = 1 WHERE id = ${unwatched.id}`), fixed);
});
test("a new file and its folder are made private to your user, at the current version", (t) => {
  const folder = join(scratchFolder(t), "not", "there", "yet");
  const store = openStore(join(folder, "tasks.db"));
  t.after(() => store.close());
  store.addTask(cli, { title: "First" });
  assert.equal(mode(folder), 0o700);
  for (const file of [store.file, `${store.file}-wal`, `${store.file}-shm`]) assert.equal(mode(file), 0o600, file);
  const raw = new DatabaseSync(store.file, { readOnly: true });
  t.after(() => raw.close());
  assert.equal(fileVersion(raw), CURRENT_VERSION);
  assert.equal(raw.prepare("PRAGMA journal_mode").get()!.journal_mode, "wal");
});

test("an existing file that others could read is made private when opened", (t) => {
  const { store } = scratchStore(t);
  store.close();
  chmodSync(store.file, 0o644);
  openStore(store.file).close();
  assert.equal(mode(store.file), 0o600);
});

test("a file from an older version is upgraded in place, keeping every task, and then keeps the rules", (t) => {
  const file = join(scratchFolder(t), "tasks.db");
  const old = new DatabaseSync(file);
  upgrade(old, file, 1);
  old.exec(`
    INSERT INTO tasks (title, notes, status, origin_kind, origin_via, created_at, updated_at)
      VALUES ('Made long ago', 'Old notes', 'open', 'you', 'window', '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z');
    INSERT INTO trail (task_id, at, by_kind, by_via, kind, text)
      VALUES (1, '2026-01-01T00:00:00.000Z', 'you', 'window', 'made', 'Made this task.');
  `);
  assert.equal(fileVersion(old), 1);
  assert.equal(old.prepare("SELECT count(*) AS n FROM sqlite_master WHERE type = 'trigger'").get()!.n, 0); // No rules yet at version 1.
  old.close();

  const store = openStore(file);
  t.after(() => store.close());
  const task = store.getTask(window, 1);
  assert.deepEqual([task.title, task.notes, task.status], ["Made long ago", "Old notes", "open"]);
  assert.equal(store.trail(window, 1)[0]!.text, "Made this task.");
  assert.equal(store.addTask(window, { title: "New" }).ref, "T-2");

  const raw = new DatabaseSync(file);
  t.after(() => raw.close());
  assert.equal(fileVersion(raw), CURRENT_VERSION);
  assert.throws(() => raw.exec("DELETE FROM trail"), /the trail only grows/);
});

/** A file as Batch 1 made it (layout version 2), with a project, a "When" day, an old repeat, a done task and a waiting one. */
function batchOneFile(file: string): void {
  const old = new DatabaseSync(file);
  upgrade(old, file, 2);
  old.exec(`
    INSERT INTO projects (name, name_key, created_at) VALUES ('Home', 'home', '2026-11-01T09:00:00.000Z');
    INSERT INTO tasks (title, notes, project_id, when_day, due_day, repeat, status, origin_kind, origin_via, created_at, updated_at)
      VALUES ('Renew passports', 'Both of us', 1, '2026-11-20', '2026-12-01', 'weekly', 'open', 'you', 'window',
              '2026-11-01T09:00:00.000Z', '2026-11-01T09:00:00.000Z');
    INSERT INTO trail (task_id, at, by_kind, by_via, kind, text) VALUES (1, '2026-11-01T09:00:00.000Z', 'you', 'window', 'made', 'Made this task.');
    INSERT INTO tasks (title, status, origin_kind, origin_via, created_at, updated_at, finished_at)
      VALUES ('Call the plumber', 'done', 'you', 'command line', '2026-11-02T09:00:00.000Z', '2026-11-03T09:00:00.000Z', '2026-11-03T09:00:00.000Z');
    INSERT INTO trail (task_id, at, by_kind, by_via, kind, text) VALUES (2, '2026-11-02T09:00:00.000Z', 'you', 'command line', 'made', 'Made this task.');
    INSERT INTO trail (task_id, at, by_kind, by_via, kind, text) VALUES (2, '2026-11-03T09:00:00.000Z', 'own session', 'connector', 'done', 'Marked it done: Booked.');
    INSERT INTO sessions (task_id, agent, attended, started_by, token_hash, started_at) VALUES (1, 'claude', 0, 'app', 'hash', '2026-11-04T09:00:00.000Z');
    INSERT INTO tasks (title, status, waiting_for_ok, origin_kind, origin_via, origin_session_id, origin_agent, origin_attended, created_at, updated_at)
      VALUES ('Wire money', 'open', 1, 'started session', 'connector', 1, 'claude', 0, '2026-11-04T09:05:00.000Z', '2026-11-04T09:05:00.000Z');
    INSERT INTO trail (task_id, at, by_kind, by_via, by_session_id, by_agent, by_attended, kind, text)
      VALUES (3, '2026-11-04T09:05:00.000Z', 'started session', 'connector', 1, 'claude', 0, 'made', 'Made this task in a session nobody was watching, so it waits for your OK.');
    UPDATE sqlite_sequence SET seq = 7 WHERE name = 'tasks';
  `);
  assert.equal(fileVersion(old), 2);
  old.close();
}

test("a file made by Batch 1 is upgraded in place: every task, trail line and ID kept, projects gone", (t) => {
  const file = join(scratchFolder(t), "tasks.db");
  batchOneFile(file);
  const store = openStore(file);
  t.after(() => store.close());

  const kept = store.getTask(window, 1);
  assert.deepEqual([kept.title, kept.notes, kept.due, kept.status], ["Renew passports", "Both of us", "2026-12-01", "open"]);
  assert.equal(kept.deferUntil, "2026-11-20", "its When day carries over as its defer day");
  assert.deepEqual(kept.repeat, { every: "week", interval: 1, weekdays: null }, "its old repeat carries over as a rule");
  assert.ok(!("project" in kept) && !("when" in kept), "no project, no When");
  assert.deepEqual([kept.suggestedAgent, kept.finishedBy, kept.toReview], [null, null, false]);

  const done = store.getTask(window, 2);
  assert.equal(done.status, "done");
  assert.deepEqual(done.finishedBy, { kind: "own session", via: "connector", sessionId: null, agent: null, attended: null }, "who finished it, from its trail");
  assert.equal(done.toReview, false, "nothing old is put in front of you");

  const waiting = store.getTask(window, 3);
  assert.equal(waiting.waitingForOk, true);
  assert.deepEqual(waiting.origin, { kind: "started session", via: "connector", sessionId: 1, agent: "claude", attended: false });
  assert.deepEqual(store.trail(window, 2).map((l) => l.text), ["Made this task.", "Marked it done: Booked."]);

  // Each task starts where it was in the lists, newest first.
  assert.ok(waiting.position < kept.position);
  // IDs are never reused: the count Batch 1 had reached carries over.
  assert.equal(store.addTask(window, { title: "New" }).ref, "T-8");
  assert.equal(store.updateTask(window, 1, { title: "Renew both passports" }).title, "Renew both passports");

  const raw = new DatabaseSync(file);
  t.after(() => raw.close());
  assert.equal(fileVersion(raw), CURRENT_VERSION);
  const tables = raw.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name").all().map((r) => r.name);
  // These, the three of layout step 10, which that step's own test names, and step 11's two (decisions).
  for (const name of ["opened", "sessions", "tasks", "trail", "decisions", "decision_trail"]) assert.ok(tables.includes(name), name);
  assert.equal(tables.length, 4 + 3 + 2);
  const columns = raw.prepare("SELECT name FROM pragma_table_info('tasks')").all().map((r) => r.name);
  for (const gone of ["project_id", "when_day", "repeat"]) assert.ok(!columns.includes(gone), gone);
  assert.equal(raw.prepare("SELECT count(*) AS n FROM pragma_foreign_key_check").get()!.n, 0, "every link between tables holds");
});

test("after the upgrade of a Batch 1 file, the database keeps every rule", (t) => {
  const file = join(scratchFolder(t), "tasks.db");
  batchOneFile(file);
  openStore(file).close();
  const raw = new DatabaseSync(file);
  t.after(() => raw.close());

  const triggers = raw.prepare("SELECT name FROM sqlite_master WHERE type = 'trigger' ORDER BY name").all().map((r) => r.name);
  // These, the two of layout step 10, which that step's own test names, step 11's (decisions) and step 12's (Batch 37).
  const before = [
    "sessions_fixed", "sessions_no_remove", "sessions_no_replace", "sessions_token_once", "sessions_watched_only_from_window",
    "tasks_next_once", "tasks_no_remove", "tasks_no_replace", "tasks_ok_only_by_approving", "tasks_ok_when_made", "tasks_origin_fixed",
    "trail_no_change", "trail_no_remove", "trail_no_replace",
  ];
  const decisions = [
    "decision_trail_no_change", "decision_trail_no_remove", "decision_trail_no_replace",
    "decisions_answer_stands", "decisions_asker_fixed", "decisions_closed_stays", "decisions_made", "decisions_no_remove", "decisions_no_replace",
    "decisions_answer_how", "decisions_answer_how_stands",
  ];
  for (const name of [...before, ...decisions]) assert.ok(triggers.includes(name), name);
  assert.equal(triggers.length, before.length + 2 + decisions.length);
  // The trail only grows.
  assert.throws(() => raw.exec("UPDATE trail SET text = 'edited' WHERE id = 1"), /the trail only grows/);
  assert.throws(() => raw.exec("DELETE FROM trail"), /the trail only grows/);
  // Where a task came from is fixed.
  assert.throws(() => raw.exec("UPDATE tasks SET origin_kind = 'you' WHERE id = 3"), /set once and can't be changed/);
  assert.throws(() => raw.exec("UPDATE tasks SET created_at = 'x' WHERE id = 1"), /set once and can't be changed/);
  // Nothing is removed for good, or written over.
  assert.throws(() => raw.exec("DELETE FROM tasks WHERE id = 1"), /can't be removed for good/);
  assert.throws(() => raw.exec("INSERT OR REPLACE INTO tasks (id, title, status, origin_kind, created_at, updated_at) VALUES (1, 'x', 'open', 'you', 'x', 'x')"), /can't be written over/);
  // The waiting-for-OK mark is cleared only by approving, and a task from a session nobody watched must wait.
  assert.throws(() => raw.exec("UPDATE tasks SET waiting_for_ok = 0 WHERE id = 3"), /cleared only by approving/);
  assert.throws(
    () => raw.exec(`INSERT INTO tasks (title, status, waiting_for_ok, origin_kind, origin_via, origin_session_id, origin_agent, origin_attended, created_at, updated_at)
                    VALUES ('Forged', 'open', 0, 'started session', 'connector', 1, 'claude', 0, 'x', 'x')`),
    /must wait for your OK/,
  );
  // The links between tables are checked again: a trail line for a task that isn't there is refused.
  assert.throws(() => raw.exec("INSERT INTO trail (task_id, at, by_kind, kind, text) VALUES (99, 'x', 'you', 'note', 'x')"), /FOREIGN KEY/);
});

/** The file's rules, each as its name and the statement that made it. */
const rulesOf = (db: DatabaseSync) =>
  db.prepare("SELECT name, sql FROM sqlite_master WHERE type = 'trigger' ORDER BY name").all().map((r) => `${r.name}: ${r.sql}`);

const busy = (e: unknown) => e instanceof StoreError && e.code === "busy";

test("opening a file whose rules are as they should be only reads it: it opens while another program is writing", (t) => {
  const { store } = scratchStore(t);
  const other = new DatabaseSync(store.file);
  t.after(() => other.close());
  other.exec("BEGIN IMMEDIATE");
  // With no wait at all, any write would be refused as busy.
  openStore(store.file, { busyTimeoutMs: 0 }).close();
  other.exec("ROLLBACK");
});

test("a file whose rules another program removed, changed or added to gets the app's own back when it is opened, and nothing else in it changes", (t) => {
  const { store, raw, plain, waiting } = storeWithRaw(t);
  store.finishTask(window, plain.id, "Done.");
  const own = rulesOf(raw);
  const before = { tasks: snapshot(store), sessions: JSON.stringify(store.sessions(window)) };
  raw.exec(`
    DROP TRIGGER trail_no_change;
    CREATE TRIGGER "Trail_No_Change" BEFORE UPDATE ON trail BEGIN SELECT 1; END;
    DROP TRIGGER tasks_origin_fixed;
    CREATE TRIGGER tasks_origin_fixed BEFORE UPDATE ON tasks BEGIN SELECT 1; END;
    DROP TRIGGER sessions_token_once;
    CREATE TRIGGER planted AFTER INSERT ON tasks BEGIN UPDATE tasks SET notes = 'planted' WHERE id = NEW.id; END;
  `);

  // Another program is writing: putting the rules back waits its turn, and gives up as busy with nothing changed.
  const other = new DatabaseSync(store.file);
  t.after(() => other.close());
  other.exec("BEGIN IMMEDIATE");
  assert.throws(() => openStore(store.file, { busyTimeoutMs: 100 }), busy);
  other.exec("ROLLBACK");
  assert.notDeepEqual(rulesOf(raw), own);

  const again = openStore(store.file);
  t.after(() => again.close());
  assert.deepEqual(rulesOf(raw), own, "the app's own rules, and only those");
  assert.equal(snapshot(again), before.tasks, "no task or trail line changed");
  assert.equal(JSON.stringify(again.sessions(window)), before.sessions, "no session record changed");
  assert.throws(() => raw.exec("UPDATE trail SET text = 'edited' WHERE id = 1"), /the trail only grows/);
  assert.throws(() => raw.exec(`UPDATE tasks SET origin_kind = 'you' WHERE id = ${waiting.id}`), /set once and can't be changed/);
  assert.equal(again.addTask(window, { title: "After" }).notes, "", "the planted rule is gone");
});

test("upgrading leaves the links between tables checked, as they were", (t) => {
  const file = join(scratchFolder(t), "tasks.db");
  const db = new DatabaseSync(file);
  t.after(() => db.close());
  upgrade(db, file, 2);
  assert.equal(db.prepare("PRAGMA foreign_keys").get()!.foreign_keys, 1);
  upgrade(db, file);
  assert.equal(db.prepare("PRAGMA foreign_keys").get()!.foreign_keys, 1);
  assert.equal(fileVersion(db), CURRENT_VERSION);
});

test("a file from a newer version of the app is refused and left exactly as it was", (t) => {
  const file = join(scratchFolder(t), "tasks.db");
  const newer = new DatabaseSync(file);
  newer.exec(`CREATE TABLE future (x); INSERT INTO future VALUES ('kept'); PRAGMA user_version = ${CURRENT_VERSION + 1}`);
  newer.close();
  chmodSync(file, 0o644);
  const before = readFileSync(file);
  const modified = statSync(file).mtimeMs;

  assert.throws(() => openStore(file), (e: unknown) => e instanceof StoreError && e.code === "newer_file" && /newer version/.test(e.message));
  assert.deepEqual(readFileSync(file), before);
  assert.equal(statSync(file).mtimeMs, modified);
  assert.equal(mode(file), 0o644);
  assert.ok(!existsSync(`${file}-wal`) && !existsSync(`${file}-shm`));
});

test("the data folder is fixed, never the app's name, and a test can't reach the real one", () => {
  assert.equal(dataFolder({ TASKS_DATA_DIR: "/somewhere/else" }), "/somewhere/else");
  const refused = (e: unknown) => e instanceof StoreError && e.code === "not_allowed" && /must set TASKS_DATA_DIR/.test(e.message);
  assert.throws(() => dataFolder({ NODE_TEST_CONTEXT: "child" }), refused);
  // Under the test runner, even an environment passed in without the runner's mark gets no real folder.
  assert.ok(process.env.NODE_TEST_CONTEXT, "this runs under the test runner");
  assert.throws(() => dataFolder({}), refused);
  assert.throws(() => openDefaultStore({}), refused);

  // Outside the test runner (a child without its mark), it is the app's fixed folder. Only the path is worked out: nothing is opened.
  const env = { ...process.env };
  for (const name of ["NODE_TEST_CONTEXT", "TASKS_DATA_DIR", "TASKS_SESSION_TOKEN", "CLAUDECODE"]) delete env[name];
  const index = pathToFileURL(join(import.meta.dirname, "..", "src", "store", "index.ts")).href;
  const code = `import { dataFolder } from ${JSON.stringify(index)}; process.stdout.write(dataFolder());`;
  const ran = spawnSync(process.execPath, ["--input-type=module", "-e", code], { env, encoding: "utf8", timeout: 30_000 });
  assert.equal(ran.status, 0, ran.stderr);
  assert.equal(ran.stdout, join(homedir(), "Library", "Application Support", "app.brega.tasks"));
});

// Other programs on the same file.

const CHILD = join(import.meta.dirname, "store-child.ts");

function startChild(t: TestContext, dataDir: string, args: string[]) {
  const proc = spawn(process.execPath, [CHILD, ...args], { env: childEnv(dataDir), stdio: ["pipe", "pipe", "pipe"] });
  let errors = "";
  proc.stderr.on("data", (chunk) => (errors += chunk));
  const seen: string[] = [];
  const waiting: { match: RegExp; resolve: (line: string) => void }[] = [];
  createInterface({ input: proc.stdout }).on("line", (line) => {
    seen.push(line);
    for (const w of waiting.filter((x) => x.match.test(line))) {
      waiting.splice(waiting.indexOf(w), 1);
      w.resolve(line);
    }
  });
  const exited = new Promise<number | null>((resolve) => proc.on("exit", resolve));
  t.after(() => void (proc.exitCode === null && proc.kill()));
  return {
    /** Sends one line and closes its input, so it can end when done. */
    send: (line: string) => proc.stdin.end(`${line}\n`),
    line: (match: RegExp) =>
      new Promise<string>((resolve, reject) => {
        const found = seen.find((l) => match.test(l));
        if (found !== undefined) return resolve(found);
        waiting.push({ match, resolve });
        void exited.then(() => reject(new Error(`The second program ended without saying ${match}. ${errors}`)));
      }),
    exited,
  };
}

test("four programs adding tasks to the same new file at the same moment all succeed: distinct IDs, nothing lost", { timeout: 60_000 }, async (t) => {
  const folder = scratchFolder(t);
  const file = join(folder, "tasks.db");
  const prefixes = ["alpha", "bravo", "charlie", "delta"];
  const children = prefixes.map((p) => startChild(t, folder, ["add", file, p, "50"]));
  await Promise.all(children.map((c) => c.line(/^ready$/)));
  for (const c of children) c.send("go");
  const results = await Promise.all(children.map(async (c) => JSON.parse(await c.line(/^\{/)) as { ids?: number[]; error?: string }));
  for (const r of results) assert.ok(r.ids, `a program failed: ${r.error}`);
  const ids = results.flatMap((r) => r.ids!).sort((a, b) => a - b);
  assert.deepEqual(ids, Array.from({ length: 200 }, (_, i) => i + 1));
  await Promise.all(children.map((c) => c.exited));

  const store = openStore(file);
  t.after(() => store.close());
  const tasks = store.listTasks(cli, { limit: 1000 });
  assert.equal(tasks.length, 200);
  for (const p of prefixes) assert.equal(tasks.filter((x) => x.title.startsWith(`${p} `)).length, 50, p);
  for (const x of tasks) assert.deepEqual(store.trail(cli, x.id).map((l) => l.kind), ["made"]);
});

test("a change waits its turn while another program is writing, then goes through", { timeout: 60_000 }, async (t) => {
  const { store, folder } = scratchStore(t);
  const holder = startChild(t, folder, ["hold", store.file, "1500"]);
  await holder.line(/^locked$/);
  const probe = new DatabaseSync(store.file, { timeout: 0 });
  t.after(() => probe.close());
  assert.throws(() => probe.exec("BEGIN IMMEDIATE"), /locked/); // The other program has the file.

  const task = store.addTask(cli, { title: "Waited" }); // Blocks until the other program lets go.
  await holder.line(/^released$/);
  // The other program's write landed first: its task has the lower number.
  assert.equal(task.ref, "T-2");
  assert.deepEqual(store.listTasks(cli).map((x) => [x.ref, x.title]), [["T-2", "Waited"], ["T-1", "held"]]);
});

test("a change that can't get its turn within the wait gives up with 'busy', and reading still works meanwhile", (t) => {
  const { store } = scratchStore(t, { busyTimeoutMs: 200 });
  store.addTask(cli, { title: "Before" });
  const other = new DatabaseSync(store.file);
  t.after(() => other.close());
  other.exec("BEGIN IMMEDIATE");
  const started = Date.now();
  assert.throws(
    () => store.addTask(cli, { title: "Blocked" }),
    (e: unknown) => e instanceof StoreError && e.code === "busy" && /busy in another program/.test(e.message),
  );
  assert.ok(Date.now() - started >= 150, "it waited before giving up");
  assert.deepEqual(store.listTasks(cli).map((x) => x.title), ["Before"]);
  other.exec("ROLLBACK");
  assert.equal(store.addTask(cli, { title: "After" }).ref, "T-2");
});
