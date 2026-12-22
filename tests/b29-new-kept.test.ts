// Batch 29, item 1: a task an agent added keeps its "New" mark until the person
// opens it in the window, across restarts. The tasks file keeps which tasks
// the person opened (layout step 9, src/store/opened.ts). Tasks already in the
// file when the step runs count as opened, opening a task adds that record and
// changes nothing else in the file, and only the window can write it: the
// command line and the connector can't reach it, and say exactly what they
// said before. Every file is in a throwaway folder; the window stays hidden.
import test, { type TestContext } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import type { Page } from "playwright-core";
import { BEFORE_UPDATE_COPY, CURRENT_VERSION, fileVersion, upgrade } from "../src/store/db.ts";
import { copiesFolder, databaseFile, openStore, type Actor, type Store } from "../src/store/index.ts";
import { markOpened, openedAmong } from "../src/store/opened.ts";
import { tasks } from "./helpers/cli-run.ts";
import { connect } from "./helpers/connector-client.ts";
import { scratchFolder } from "./helpers/scratch.ts";
import { cli, ownSession, scratchStore, window } from "./helpers/store-setup.ts";
import { eventually, launchApp } from "./helpers/window.ts";
import { OWN, YOU } from "./security-window-helpers.ts";
import { openTask, rowShown, TODAY } from "./window-edit-helpers.ts";

const ROOT = resolve(import.meta.dirname, "..");
const SRC = join(ROOT, "src");
const DOOR = join(SRC, "store", "opened.ts");

/** Everything in the file but the opened records: its layout, its version, and every row of every other table. */
function fileWithoutOpened(file: string): string {
  const raw = new DatabaseSync(file, { readOnly: true });
  try {
    const layout = raw.prepare("SELECT type, name, tbl_name, sql FROM sqlite_master ORDER BY type, name").all();
    const tables = layout.filter((r) => r.type === "table" && r.name !== "opened").map((r) => String(r.name));
    const rows = Object.fromEntries(tables.map((name) => [name, raw.prepare(`SELECT * FROM "${name}" ORDER BY rowid`).all()]));
    return JSON.stringify({ version: fileVersion(raw), layout, rows });
  } finally {
    raw.close();
  }
}

const openedRecords = (file: string): number[] => {
  const raw = new DatabaseSync(file, { readOnly: true });
  try {
    return raw.prepare("SELECT task_id FROM opened ORDER BY task_id").all().map((r) => Number(r.task_id));
  } finally {
    raw.close();
  }
};

test("tasks in the file before the update count as opened; the copy before it is taken first", (t) => {
  // A file at layout 8, the one before this step, with the person's own task and two an agent added.
  const folder = scratchFolder(t);
  const file = join(folder, "tasks.db");
  const old = new DatabaseSync(file);
  upgrade(old, file, 8);
  const add = old.prepare(
    `INSERT INTO tasks (title, status, origin_kind, origin_via, created_at, updated_at)
       VALUES (?, 'open', ?, ?, '2026-11-20T09:00:00.000Z', '2026-11-20T09:00:00.000Z')`,
  );
  add.run("Renew the lease", "you", "window");
  add.run("Book the Porto hotel", "own session", "connector");
  add.run("Book the Porto flights", "own session", "connector");
  old.close();

  const store = openStore(file);
  t.after(() => store.close());
  const copy = join(copiesFolder(folder), BEFORE_UPDATE_COPY);
  assert.ok(existsSync(copy), "the copy before the update is there");
  const raw = new DatabaseSync(copy, { readOnly: true });
  assert.equal(fileVersion(raw), 8, "the copy is the file as it was, before the step");
  raw.close();
  assert.ok(CURRENT_VERSION >= 9, "step 9 is in the layout (later steps add their own)");
  assert.deepEqual(openedRecords(file), [1, 2, 3], "every task already there counts as opened");
  assert.deepEqual([...openedAmong(store, [1, 2, 3])].sort(), [1, 2, 3], "so none of them is New");

  // One an agent adds after the update is not opened.
  const fresh = store.addTask(ownSession, { title: "Book the Porto car" }).id;
  assert.deepEqual([...openedAmong(store, [1, 2, 3, fresh])].sort(), [1, 2, 3]);
});

test("opening a task adds its opened record and changes nothing else in the file", (t) => {
  const { store } = scratchStore(t);
  const mine = store.addTask(window, { title: "Call the bank", notes: "Ask about the fee." }).id;
  const agents = store.addTask(ownSession, { title: "Book the Porto hotel", notes: "Two nights." }).id;
  store.addTrailLine(ownSession, agents, "Looked at three hotels.");
  const before = fileWithoutOpened(store.file);
  assert.deepEqual(openedRecords(store.file), []);

  assert.equal(markOpened(store, window, agents), true, "written");
  assert.deepEqual(openedRecords(store.file), [agents], "only the opened record is added");
  assert.equal(fileWithoutOpened(store.file), before, "task rows, trail, sessions and layout as they were");

  assert.equal(markOpened(store, window, agents), false, "a second open writes nothing");
  assert.equal(markOpened(store, window, mine), false, "his own task is never New, so nothing is written");
  assert.deepEqual(openedRecords(store.file), [agents]);
  assert.equal(fileWithoutOpened(store.file), before);
  assert.throws(() => markOpened(store, window, 999), { code: "not_found" });
});

test("only the window can mark a task opened", (t) => {
  const { store } = scratchStore(t);
  const id = store.addTask(ownSession, { title: "Book the Porto hotel" }).id;
  const session = store.startSession(window, id, "trainer").session;
  const others: Actor[] = [cli, ownSession, { kind: "started session", via: "connector", session }, { kind: "app", why: "the next repeat" }];
  for (const actor of others) {
    assert.throws(() => markOpened(store, actor, id), { code: "not_allowed" }, `${actor.kind} ${"via" in actor ? actor.via : ""}`);
  }
  assert.deepEqual(openedRecords(store.file), []);
});

/** Every file of this project that `start` loads, directly or not. */
function reach(start: string): Set<string> {
  const seen = new Set<string>();
  const queue = [start];
  while (queue.length > 0) {
    const file = queue.pop()!;
    if (seen.has(file)) continue;
    seen.add(file);
    const text = readFileSync(file, "utf8");
    for (const pattern of [/\bfrom\s*["']([^"']+)["']/g, /\bimport\s*\(?\s*["']([^"']+)["']/g, /\brequire\s*\(\s*["']([^"']+)["']\s*\)/g]) {
      for (const m of text.matchAll(pattern)) {
        if (!m[1]!.startsWith(".")) continue;
        const target = resolve(dirname(file), m[1]!);
        assert.ok(existsSync(target), `${relative(ROOT, file)} imports ${m[1]}, which isn't there`);
        queue.push(target);
      }
    }
  }
  return seen;
}

const tsFiles = (folder: string): string[] =>
  readdirSync(folder, { recursive: true, encoding: "utf8" })
    .map((name) => join(folder, name))
    .filter((path) => path.endsWith(".ts") && statSync(path).isFile());

test("the command line and the connector can't reach the door, and nothing else writes an opened record", () => {
  assert.ok(reach(join(SRC, "main", "ipc.ts")).has(DOOR), "the window reaches it, and the walk would see it");
  const starts = [...tsFiles(join(SRC, "cli")), ...tsFiles(join(SRC, "connector")), join(ROOT, "bin", "tasks"), join(SRC, "store", "index.ts")];
  assert.ok(starts.length > 5);
  for (const start of starts) assert.ok(!reach(start).has(DOOR), `${relative(ROOT, start)} can reach src/store/opened.ts`);
  for (const file of tsFiles(SRC)) {
    if (file === DOOR || file === join(SRC, "store", "db.ts")) continue;
    assert.doesNotMatch(readFileSync(file, "utf8"), /\b(INTO|UPDATE|FROM)\s+opened\b/i, `${relative(ROOT, file)} touches the opened records`);
  }
  // In db.ts, only layout step 9 writes it, once, at the update.
  assert.equal(readFileSync(join(SRC, "store", "db.ts"), "utf8").match(/INTO opened\b/g)?.length, 1);
});

test("the command line's and the connector's output is the same before and after he opens a task", async (t: TestContext) => {
  const folder = scratchFolder(t);
  const store = openStore(databaseFile(folder));
  t.after(() => store.close());
  store.addTask(window, { title: "Call the bank", due: TODAY });
  const id = store.addTask(ownSession, { title: "Book the Porto hotel", notes: "Two nights." }).id;

  const look = async () => {
    const list = tasks(folder, ["list", "--all", "--deferred", "--json"]);
    const show = tasks(folder, ["show", String(id), "--json"]);
    const c = await connect(t, folder);
    const said = [await c.call("list_tasks", {}), await c.call("read_task", { id })].map((r) => r.text);
    await c.close();
    return { list, show, said };
  };
  const before = await look();
  assert.equal(before.list.code, 0, before.list.err);
  assert.equal(before.show.code, 0, before.show.err);
  assert.ok(markOpened(store, window, id));
  assert.deepEqual(await look(), before, "byte for byte");
});

// The window ------------------------------------------------------------------

const marked = (page: Page) =>
  page.evaluate(() => [...document.querySelectorAll<HTMLElement>("#view .row[data-task-id]")].filter((row) => row.querySelector(".row-new")).map((row) => Number(row.dataset.taskId)).sort((a, b) => a - b));

test("a task an agent added is New after Brega restarts, until he opens it, and not after", async (t) => {
  const ids: Record<string, number> = {};
  const first = await launchApp(t, {
    prepare: (s: Store) => {
      ids.mine = s.addTask(YOU, { title: "Call the bank", due: TODAY }).id;
      ids.hotel = s.addTask(OWN, { title: "Book the Porto hotel", due: TODAY }).id;
      ids.flights = s.addTask(OWN, { title: "Book the Porto flights", due: TODAY }).id;
    },
  });
  await rowShown(first.page, ids.flights!);
  await eventually(async () => JSON.stringify(await marked(first.page)) === JSON.stringify([ids.hotel, ids.flights]), 3_000, "both agent tasks New");
  await first.app.close();

  // Brega starts again: still New, neither was opened.
  const second = await launchApp(t, { folder: first.folder });
  await rowShown(second.page, ids.flights!);
  await eventually(async () => JSON.stringify(await marked(second.page)) === JSON.stringify([ids.hotel, ids.flights]), 3_000, "both still New after a restart");

  // The person opens one: its mark goes at once, and the file keeps it.
  await openTask(second.page, ids.hotel!);
  await eventually(async () => JSON.stringify(await marked(second.page)) === JSON.stringify([ids.flights]), 3_000, "the hotel's mark gone");
  await eventually(() => openedAmong(second.store, [ids.hotel!]).has(ids.hotel!), 3_000, "the file says he opened it");
  // The person's own task opened: nothing written for it.
  await openTask(second.page, ids.mine!);
  await second.app.close();
  assert.deepEqual([...openedAmong(second.store, [ids.mine!, ids.hotel!, ids.flights!])], [ids.hotel], "only the agent's task he opened");

  // And again: the one the person opened stays unmarked, the other is still New.
  const third = await launchApp(t, { folder: first.folder });
  await rowShown(third.page, ids.flights!);
  await eventually(async () => JSON.stringify(await marked(third.page)) === JSON.stringify([ids.flights]), 3_000, "only the flights New");
});
