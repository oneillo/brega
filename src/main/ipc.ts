// The main process's side of src/window/contract.ts: it answers the window
// and makes its changes in the store, always as you in the window. It
// also tells the window when anything in the store changed, so a change an
// agent makes shows within a couple of seconds with no refresh button.
import { app, ipcMain, type IpcMainInvokeEvent, type WebContents } from "electron";
import { dataFolder, StoreError, today as todayOf, type Store, type Task, type TaskId } from "../store/index.ts";
import { LIMITS } from "../store/inputs.ts";
import { markOpened } from "../store/opened.ts";
import { listAgents, startWith, wordGuess } from "../launch/agents.ts";
import { underTest } from "../under-test.ts";
import { CHANNELS, menuStateOf, type ActionResult, type Change, type ChangeResult, type Detail, type View, type ViewRequest } from "../window/contract.ts";
import { FILE_STAYED_BUSY } from "../window/words.ts";
import { decide, decisionDetail } from "./decisions.ts";
import { detailLinks, openDecisionFile, openLink } from "./links.ts";
import { taskMenuState, viewShown } from "./menu.ts";
import { openBridge } from "../reminders/bridge.ts";
import { readChosenLists } from "../reminders/types.ts";
import { isReminderAction, reminderAnswers, reviewAnswer } from "./review.ts";
import { forWindow } from "./said.ts";
import { startAnswers, startFacts } from "./start.ts";
import { giveUpUnderTest, windowTurns } from "./turn.ts";
import { buildView } from "./views.ts";
import { isId, YOU } from "./you.ts";

/** How often the main process asks the store whether another program wrote to it. */
export const WATCH_MS = 700;

const record = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);

function taskId(value: unknown): TaskId {
  if (!isId(value)) throw new StoreError("invalid", "That isn't a task.");
  return value;
}

const WHOSE = ["mine", "agents", "all"];

/** Under the test runner only: a region for the Mac, so a test can give the window one apart from its language. The installed app takes no setting. */
export const REGION_ENV = "TASKS_TEST_REGION";

/**
 * The Mac's region, which sets how it writes a date ("12/1" or "1/12"), as
 * Electron reads it: it can differ from the language the window is in
 * (review B12-R3).
 */
export function macRegion(env: NodeJS.ProcessEnv = process.env): string {
  const stand = underTest(env) ? env[REGION_ENV] : undefined;
  return stand || app.getSystemLocale();
}

/**
 * Under the test runner only: the time the window goes by, as "2026-11-18T09:00"
 * (the Mac's own time), read at every look, so a test can fix the day the
 * scene and the list's groups go by, and move it past midnight while the app
 * runs (Batch 16, item 3). The installed app takes no setting.
 */
export const NOW_ENV = "TASKS_TEST_NOW";

/** The time the window goes by: the Mac's clock, or the test's. */
export function windowClock(env: NodeJS.ProcessEnv = process.env): Date {
  const stand = underTest(env) ? env[NOW_ENV] : undefined;
  const at = stand ? new Date(stand) : null;
  return at && !Number.isNaN(at.getTime()) ? at : new Date();
}

/** A write the tasks file stayed too busy for: nothing was changed (Batch 10, F-37). */
const STAYED_BUSY = { ok: false, code: "busy", message: FILE_STAYED_BUSY } as const satisfies ChangeResult & ActionResult;

/** The request, checked: anything else the window might send is refused. */
function viewRequest(value: unknown): ViewRequest {
  if (record(value)) {
    if (typeof value.search === "string") return { search: value.search };
    if (value.tab === "review" || value.tab === "decisions" || value.tab === "done") return { tab: value.tab };
    if (value.tab === "tasks" && typeof value.whose === "string" && WHOSE.includes(value.whose)) {
      return { tab: "tasks", whose: value.whose as "mine", showDeferred: value.showDeferred === true };
    }
  }
  throw new StoreError("invalid", "That isn't a list the app has.");
}

/** Makes one change. The store checks every part of it; this only picks the call. */
function apply(store: Store, change: unknown): { before: Task | null; task: Task } {
  if (!record(change) || typeof change.op !== "string") throw new StoreError("invalid", "That isn't a change the app knows.");
  const c = change as Change;
  if (c.op === "add") return { before: null, task: store.addTask(YOU, record(c.task) ? c.task : { title: "" }) };
  const id = taskId((c as { id?: unknown }).id);
  const before = store.getTask(YOU, id);
  const note = (n: unknown) => (typeof n === "string" ? n : undefined);
  switch (c.op) {
    case "update":
      return { before, task: store.updateTask(YOU, id, record(c.changes) ? c.changes : {}) };
    case "move":
      return { before, task: store.moveTask(YOU, id, c.before === null ? null : taskId(c.before)) };
    case "finish":
      return { before, task: store.finishTask(YOU, id, note(c.note)) };
    case "drop":
      return { before, task: store.dropTask(YOU, id, note(c.note)) };
    case "restore":
      return { before, task: store.restoreTask(YOU, id, { inProgress: c.inProgress === true, takeBackNext: c.takeBackNext === true }) };
    default:
      throw new StoreError("invalid", "That isn't a change the app knows.");
  }
}

/** A task whole, with its trail, the session on it now or the one that stopped, and whom Start names. */
export function detailOf(store: Store, task: Task): Detail {
  const trail = store.trail(YOU, task.id);
  const [last] = store.sessions(YOU, { taskId: task.id, limit: 1 });
  const running = last && last.endedAt === null ? last : null;
  let stopped: Detail["stopped"] = null;
  if (last && last.endedUnfinished === true && (task.status === "open" || task.status === "in_progress")) {
    const own = trail.filter((line) => line.by.sessionId === last.id && line.kind === "note");
    stopped = { session: last, lastLine: own.at(-1) ?? null };
  }
  const agents = listAgents();
  // The agent whose session stopped before it was done comes after a suggested agent and before the guess (Batch 15, item 1).
  const stoppedAgent = stopped?.session.agent ?? null;
  return {
    task,
    trail,
    running,
    stopped,
    startWith: startWith(task, agents, stoppedAgent),
    agents,
    guess: wordGuess(task, agents, stoppedAgent),
    madeIn: madeInOf(store, task),
    // Batch 14: what Start needs that this Mac lacks, and a hand-off nothing here will start.
    ...startFacts(task),
    // Batch 9, item 8: none while it waits for your OK, or while a run nobody watched has them off (links.ts, F12).
    ...detailLinks(task, trail),
    // B37-S6: Start is fenced by a decision a run nobody watched asked, and nothing on the trail says so.
    ...(store.runTouched(YOU, task.id) === "asked" ? { askedByRun: true } : {}),
  };
}

/** How many of the latest sessions madeInOf looks through for the one that made a task. */
const SESSIONS_LOOKED_AT = LIMITS.listMax;

/** Where a task waiting for your OK came from: the session that made it, and the task it was started for. */
function madeInOf(store: Store, task: Task): Detail["madeIn"] {
  const { origin } = task;
  if (!task.waitingForOk || origin.kind !== "started session" || origin.sessionId === null) return null;
  // The store looks sessions up by task, not by number, so this looks through the latest ones.
  const session = store.sessions(YOU, { limit: SESSIONS_LOOKED_AT }).find((s) => s.id === origin.sessionId);
  if (!session) return null;
  let startedFor: Pick<Task, "id" | "ref" | "title"> | null = null;
  try {
    const { id, ref, title } = store.getTask(YOU, session.taskId);
    startedFor = { id, ref, title };
  } catch (e) {
    if (!(e instanceof StoreError)) throw e;
  }
  return { session, startedFor };
}

export interface WindowAnswers {
  /** Tell every window that the store changed: all but `except`, the window that made the change and redraws itself. */
  changed(except?: WebContents): void;
  /** Whether a window's write is waiting its turn for the tasks file. */
  writing(): boolean;
  /** Once no window's write is waiting: each made, or given up on. */
  settled(): Promise<void>;
  /** Stop answering and watching. */
  stop(): void;
}

/**
 * Answer the window's calls with `store`. `isOurs` says whether a call came
 * from the app's own page (nothing else should be able to send one), and
 * `windows` gives the pages to tell about changes.
 */
export function answerWindow(
  store: Store,
  isOurs: (event: Pick<IpcMainInvokeEvent, "senderFrame">) => boolean,
  windows: () => WebContents[],
  clock: () => Date = () => windowClock(),
): WindowAnswers {
  // The window that made a change reloads once its call returns, so it isn't told as well: that built the view twice (Batch 20, F-5).
  // Compared as the same object (Electron keeps one per page), so a page closed meanwhile is never asked its number.
  const changed = (except?: WebContents) => {
    for (const w of windows()) if (w !== except && !w.isDestroyed()) w.send(CHANNELS.changed);
  };
  // The window's writes wait their turn for the file without freezing the app (turn.ts).
  const turns = windowTurns(store.file, { giveUpMs: giveUpUnderTest() });
  // The two Reminders lists as Settings keeps them, for the names on Review's waiting reminders (Batch 34).
  const reminderLists = () => readChosenLists(dataFolder());
  const ours = (event: IpcMainInvokeEvent) => {
    if (!isOurs(event)) throw new Error("Not the app's own window.");
  };
  const guard =
    <A extends unknown[], R>(fn: (...args: A) => R) =>
    (event: IpcMainInvokeEvent, ...args: A): R => {
      ours(event);
      return fn(...args);
    };
  /** As guard, and gives the call the window that sent it. */
  const guardFrom =
    <A extends unknown[], R>(fn: (sender: WebContents, ...args: A) => R) =>
    (event: IpcMainInvokeEvent, ...args: A): R => {
      ours(event);
      return fn(event.sender, ...args);
    };

  ipcMain.handle(
    CHANNELS.view,
    guard((request: unknown, aside: unknown): View => {
      const asked = viewRequest(request);
      // View's ticks in the menu follow what the window shows (Batch 9, item 11), not what it reads aside (review B17-R1).
      if (aside !== true) viewShown(asked);
      return { ...buildView(store, YOU, asked, clock(), reminderLists), region: macRegion() };
    }),
  );

  ipcMain.handle(
    CHANNELS.detail,
    guard((id: unknown): Detail | null => {
      try {
        const task = store.getTask(YOU, taskId(id));
        return detailOf(store, task);
      } catch (e) {
        if (e instanceof StoreError && (e.code === "not_found" || e.code === "invalid")) return null;
        throw e;
      }
    }),
  );

  ipcMain.handle(
    CHANNELS.change,
    guardFrom((sender, change: unknown): Promise<ChangeResult> =>
      turns.inTurn((): ChangeResult => {
        try {
          const result = apply(store, change);
          changed(sender);
          return { ok: true, ...result };
        } catch (e) {
          // The store's words name tasks by number, for agents: the window names them by title (Batch 10, F-7).
          if (e instanceof StoreError) return { ok: false, code: e.code, message: forWindow(store, e.message, e.code) };
          console.error(e);
          return { ok: false, code: "failed", message: "Something went wrong, and the change wasn't made." };
        }
      }, () => STAYED_BUSY),
    ),
  );

  // Start (Batch 3, item 1: src/main/start.ts) and Review's buttons (item 3: src/main/review.ts).
  const starting = startAnswers(store);
  ipcMain.handle(CHANNELS.agents, guard(() => starting.agents()));
  ipcMain.handle(
    CHANNELS.start,
    guardFrom(async (sender, id: unknown, agent: unknown): Promise<ActionResult> => {
      // Its turn after the edits sent before it, without a place in the line: a start can take a while in Rex, and edits shouldn't wait for it.
      if (!(await turns.free())) return STAYED_BUSY;
      const result = await starting.start(id, agent);
      changed(sender);
      return result;
    }),
  );
  ipcMain.handle(CHANNELS.showInRex, guard((sessionId: unknown) => starting.showInRex(sessionId)));
  // A reminder waiting for his OK (Batch 34): Approve sends it through the
  // bridge, which can take a while, so like Start it waits for the writes
  // before it, without holding the line for the ones after.
  const reminders = reminderAnswers(store, () => openBridge(dataFolder()), reminderLists);
  ipcMain.handle(
    CHANNELS.review,
    guardFrom(async (sender, action: unknown) => {
      if (isReminderAction(action)) {
        if (!(await turns.free())) return STAYED_BUSY;
        const result = await reminders(action);
        changed(sender);
        return result;
      }
      return turns.inTurn(() => {
        const result = reviewAnswer(store, action);
        changed(sender);
        return result;
      }, () => STAYED_BUSY);
    }),
  );
  // A link in a task's notes (Batch 9, item 8: src/main/links.ts). It changes nothing in the store.
  ipcMain.handle(CHANNELS.openLink, guard((id: unknown, target: unknown) => openLink(store, id, target)));
  // The Decisions tab (Batch 36: src/main/decisions.ts). Only his click in
  // the window answers: nothing here approves a task or starts a session.
  // Opening a decision marks nothing.
  ipcMain.handle(CHANNELS.decision, guard((id: unknown) => decisionDetail(store, id, clock())));
  ipcMain.handle(
    CHANNELS.decide,
    guardFrom((sender, action: unknown): Promise<ActionResult> =>
      turns.inTurn((): ActionResult => {
        const result = decide(store, action);
        if (result.ok) changed(sender);
        return result;
      }, () => STAYED_BUSY),
    ),
  );
  // One of a decision's files, as a task's links: for his click, checked again, never from a run nobody watched (src/main/links.ts).
  ipcMain.handle(CHANNELS.openDecisionFile, guard((id: unknown, target: unknown) => openDecisionFile(store, id, target)));
  // What the Task menu's items have to act on (Batch 11, G-10), told only when it changes.
  ipcMain.on(CHANNELS.menuState, (event, state: unknown) => {
    if (!isOurs(event) || !record(state)) return;
    taskMenuState(menuStateOf(state));
  });
  // He opened a task (Batch 29): an agent's task loses its New mark for good.
  // The page has already taken the mark off; this writes it down, in its turn.
  ipcMain.on(CHANNELS.opened, (event, id: unknown) => {
    if (!isOurs(event) || !isId(id)) return;
    void turns.inTurn(
      () => {
        try {
          markOpened(store, YOU, id);
        } catch (e) {
          // A task gone or a busy file: the mark stays in the page's memory until the window starts again.
          if (!(e instanceof StoreError)) console.error(e);
        }
      },
      () => undefined,
    );
  });

  // Another program's change (an agent through its connector, the command
  // line), or a new day (what is past due, today and tomorrow moves on).
  let seen = store.dataVersion();
  let day = todayOf(clock());
  const watch = setInterval(() => {
    try {
      const now = store.dataVersion();
      const today = todayOf(clock());
      if (now !== seen || today !== day) {
        seen = now;
        day = today;
        changed();
      }
    } catch {
      // The file is busy for longer than the wait: try again next time.
    }
  }, WATCH_MS);

  return {
    changed,
    writing: () => turns.writing(),
    settled: () => turns.settled(),
    stop() {
      clearInterval(watch);
      turns.close();
      for (const channel of [CHANNELS.view, CHANNELS.detail, CHANNELS.change, CHANNELS.agents, CHANNELS.start, CHANNELS.showInRex, CHANNELS.review, CHANNELS.openLink, CHANNELS.decision, CHANNELS.decide, CHANNELS.openDecisionFile]) {
        ipcMain.removeHandler(channel);
      }
      ipcMain.removeAllListeners(CHANNELS.menuState);
      ipcMain.removeAllListeners(CHANNELS.opened);
    },
  };
}
