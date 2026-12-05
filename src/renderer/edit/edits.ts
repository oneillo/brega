// Every change editing makes, and undo. A change goes to the store as
// you in the window (the shell's api); when it is made, the window
// remembers how to take it back. Undo is a new change, so the trail only
// grows: an add is undone by dropping the task, a finish or drop by bringing
// it back, bringing back by finishing or dropping it again, a change by
// setting the old parts back, and a move by moving it back. A change of due
// day is also moved back to its place in its old day, as a drag is.
//
// Undo takes back only what is still as this window left it: if an agent
// changed a part since, that part stays as the agent left it, and an add or
// a finish, drop or bring back is left as it is once an agent has moved the
// task on (its status changed, or an agent wrote on its trail). Undoing a
// finish of a task that was in progress brings it back in progress.
//
// Undoing a finish of a repeating task takes back the next one that finish
// made, if nobody has touched it; the store decides that under its lock, and
// the notice says what it did (Batch 6). Other parts of the window that
// change a task (Dismiss, Reopen) go through these edits too (installedEdits),
// so Command-Z takes their changes back as well. So do Looks good and Clear
// all (Batch 10, F-2): Command-Z puts those tasks back in Review, each one
// that hasn't changed since. Before, they went past this list, and Command-Z
// reached past them to an older change.
//
// Undo takes back the latest change the person made before pressing it, even one
// still on its way to the store (the tasks file busy in another program, a
// tick): it waits for those first. If the latest one wasn't made, it says so
// and takes back nothing older. Approve, Start and an agent picked beside
// Start can't be undone: Command-Z right after one says so instead of
// reaching past it, and the next Command-Z goes on as before (Batch 10,
// review R-4).
//
// A notice about a change Command-Z would take back has an Undo button
// (Batch 12, item 3) that is Command-Z: it calls undo() below, so the two
// share one guard and one list, and pressing both at once takes back one
// change. It is offered only while the change its notice is about is the
// one Command-Z would take back: the moment anything newer is sent, or an
// undo starts, it is taken off. A notice said by another part right after
// its change (Added, Dismissed, Reopened, where a defer or Who sent it) gets
// it through the shell's undoFor, in the same turn as the change's answer;
// later, a notice that isn't about the change can't be given it. After an
// undo, the notice says what was put back and what was not: a hand-off the
// change called off stays off (make-better M-6), as the window can't hand a
// task off.
import { today as todayOf } from "../../store/groups.ts";
import { nextMade, nextUndone } from "../../store/repeat.ts";
import type { ActionResult, Change, ChangeResult, Day, Looked, ReviewAction, Task, TaskChanges, TaskId, TrailEntry } from "../../window/contract.ts";
import { agentName } from "../lists/words.ts";
import type { Shell, Undo } from "../shell/shell.ts";
import { deferredWords, handoffStillOff, named, withoutNumbers } from "./notices.ts";

type Part = keyof TaskChanges;

/** A task, or a row of one: what a change needs, and its title for the notice. */
type Named = Pick<Task, "id" | "title">;

type Step =
  /** `after` is the task as this window left it. */
  | { op: "add"; id: TaskId; after: Task }
  /** A finish, drop or bring back: `was` is the status before, `handoff` the agent a hand-off waited for then (a finish or drop calls it off). */
  | { op: "status"; id: TaskId; was: Task["status"]; after: Task; handoff: string | null }
  | { op: "update"; id: TaskId; before: Task; after: Task; parts: Part[] }
  /**
   * Moved up or down its day: `anchor` is the task it was just before (null:
   * it was last). With `day`, its due day changed: it goes back to its place
   * only once it is due that day again (M-12).
   */
  | { op: "move"; id: TaskId; anchor: TaskId | null; day?: Day | null }
  /** Looks good or Clear all: the tasks it cleared, and which of them Review showed (for the notice). */
  | { op: "review"; looked: Looked[]; shown: TaskId[] };

interface Entry {
  /** Its place in the order the person made changes, given as it is sent: one still on its way keeps its place. */
  seq: number;
  /** For "Undid ...": 'marking "Water the plants" done'. */
  what: string;
  /** The task, as a notice names it: for "Nothing to undo". */
  name: string;
  steps: Step[];
  /** A change undo can't take back (Approve, Start, a pick beside Start): what Command-Z says right after it. */
  cant?: string;
}

/** What Command-Z says when the latest change the person made, still on its way when they pressed it, wasn't made. */
export const LAST_NOT_MADE = "Nothing to undo: your last change wasn't made.";

/** A tick in the done box: the finish, sent at once, and a way to take it back as undo would. */
export interface Tick {
  /** Whether the task was marked done. */
  finished: Promise<boolean>;
  /** Take the finish back, once it has gone in: a second tick in its moment (rows.ts). */
  takeBack(): Promise<void>;
}

/** How many changes back undo can go. */
const MOST = 50;

const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

export interface Edits {
  /** The day, as the main process sees it. */
  today(): Day;
  /** The Mac's region, for reading a typed "12/1" (review B12-R3); the window's own language until the first view comes. */
  region(): string | undefined;
  /**
   * Make changes as one step that undo takes back together. `what` names it
   * for undo's notice ('moving "Water the plants"'). A move needs `anchor`: the task it was
   * just before, to put it back. A refusal is said in the notice line, and
   * stops the rest. Gives the last result.
   */
  run(what: string | ((task: Task) => string), changes: Change[], anchor?: TaskId | null): Promise<ChangeResult | null>;
  /** Take back the window's last change: the latest the person made before pressing it, once it is in. */
  undo(): Promise<void>;
  finish(task: Named): Promise<void>;
  /** Mark done from the done box, with a way to take it back. */
  tick(task: Named): Tick;
  /**
   * A change undo can't take back (Approve, Start, a pick beside Start), on
   * its way: when `words` gives words for its answer, Command-Z right after
   * it says them instead of reaching past it. Gives the answer.
   */
  cantUndo<T>(act: Promise<T>, words: (result: T) => string | null): Promise<T>;
  drop(task: Named): Promise<void>;
  restore(task: Named): Promise<void>;
  deferTo(task: Named, day: Day): Promise<void>;
  /** Looks good on `task`, or Clear all on the rows drawn: said in the notice, and Command-Z puts them back. */
  review(action: Extract<ReviewAction, { op: "looks-good" | "clear-all" }>, task?: Named): Promise<ActionResult>;
}

/** What a Looks good or Clear all is called in undo's notices. */
const clearingWhat = (shown: number, task?: Named) => (task ? named(task.title) : `${shown} task${shown === 1 ? "" : "s"}`);

/** The window's edits, once editing is installed. */
let installed: Edits | null = null;

/** The window's edits, for a part outside editing whose changes undo should take back too (Dismiss, Reopen). Null before editing is installed. */
export const installedEdits = (): Edits | null => installed;

export function createEdits(shell: Shell): Edits {
  const stack: Entry[] = [];
  let undoing = false;
  /** The last place given in the order the person made changes. */
  let sent = 0;
  /** Changes on their way, by place: each resolves to whether it was made. */
  const onTheirWay = new Map<number, Promise<boolean>>();
  const track = (seq: number, going: Promise<boolean>) => {
    const made = going.catch(() => false);
    onTheirWay.set(seq, made);
    void made.then(() => onTheirWay.delete(seq));
  };
  /** Kept in the order the person made them, whatever order their answers came in. */
  const push = (entry: Entry) => {
    let at = stack.length;
    while (at > 0 && stack[at - 1]!.seq > entry.seq) at -= 1;
    stack.splice(at, 0, entry);
    if (stack.length > MOST) stack.shift();
  };

  // The notice's Undo button (Batch 12, item 3) ------------------------------------------

  /** Whether Command-Z, pressed now, would take back `entry`: the latest change kept, with nothing sent or undone since. */
  const nextBack = (entry: Entry) => !undoing && entry.cant === undefined && sent === entry.seq && stack.at(-1) === entry;
  /** Undo for a notice about `entry`, while Command-Z would take it back: pressing it is pressing Command-Z. */
  const offerFor = (entry: Entry | undefined): Undo | null =>
    entry !== undefined && nextBack(entry)
      ? () => {
          if (nextBack(entry)) void edits.undo();
          else shell.dropUndo();
        }
      : null;
  /** A change just answered, whose notice another part may say at once. */
  let pending: Entry | undefined;
  const justMade = (seq: number) => {
    const entry = stack.find((e) => e.seq === seq);
    pending = entry;
    // Only the notice said in the same turn as the answer is about it: a later one isn't.
    if (entry) setTimeout(() => pending === entry && (pending = undefined));
  };
  shell.undoFor = () => {
    const offer = offerFor(pending);
    pending = undefined;
    return offer;
  };
  /** Something newer is sent, or an undo starts: an Undo on the notice would now take back something other than it says. */
  const withdraw = () => {
    pending = undefined;
    shell.dropUndo();
  };
  /** The next place in the order the person made changes, for a change now on its way. */
  const nextSeq = () => {
    withdraw();
    return ++sent;
  };

  /** An agent as the window names it. */
  const label = (name: string) => shell.state.detail?.agents.find((a) => a.name.toLowerCase() === name.toLowerCase())?.label ?? agentName(name);
  /** The agent whose hand-off the change in `step` called off, if it did: undo can't hand it off again (M-6). */
  const calledOff = (step: Exclude<Step, { op: "move" | "review" }>): string | null => {
    if (step.op === "status") return step.handoff;
    if (step.op === "update" && step.before.handoffAt !== null && step.after.handoffAt === null) return step.before.who;
    return null;
  };

  const stepOf = (change: Change, result: ChangeResult & { ok: true }, anchor: TaskId | null): Step | null => {
    const id = result.task.id;
    switch (change.op) {
      case "add":
        return { op: "add", id, after: result.task };
      case "finish":
      case "drop":
      case "restore":
        return result.before
          ? { op: "status", id, was: result.before.status, after: result.task, handoff: result.before.handoffAt === null ? null : result.before.who }
          : null;
      case "update": {
        if (!result.before) return null;
        const parts = (Object.keys(change.changes) as Part[]).filter((p) => !same(result.before![p], result.task[p]));
        return parts.length > 0 ? { op: "update", id, before: result.before, after: result.task, parts } : null;
      }
      case "move":
        return { op: "move", id, anchor };
    }
  };

  /**
   * Command-Z after Looks good or Clear all: back in Review, each task that
   * hasn't changed since (the store decides, under its lock), and the
   * notice says how many.
   */
  const undoReview = async (entry: Entry, step: Extract<Step, { op: "review" }>): Promise<void> => {
    const result = await shell.api.review({ op: "back-to-review", looked: step.looked });
    if (!result.ok) return shell.say(result.message, "failed");
    const back = new Set((result.looked ?? []).map((l) => l.id));
    const shownBack = step.shown.filter((id) => back.has(id)).length;
    if (shownBack === 0) return shell.say(`Nothing to undo: ${entry.name} has changed since.`);
    const where =
      shownBack < step.shown.length
        ? `${shownBack} of them are back in Review. The rest have changed since.`
        : step.shown.length === 1
          ? "It is back in Review."
          : "They are back in Review.";
    shell.say(`Undid ${entry.what}. ${where}`);
  };

  /**
   * Whether an agent has moved the task on since this window left it: its
   * status, or a line on its trail. The app's own line from the change itself
   * (a repeating task naming its next one) doesn't count.
   */
  const movedOn = async (step: { id: TaskId; after: Task }): Promise<boolean> => {
    const now = await shell.api.detail(step.id);
    if (!now) return true;
    if (now.task.status !== step.after.status) return true;
    const ownLine = (line: TrailEntry) => line.by.kind === "app" && line.at === step.after.updatedAt;
    return now.trail.some((line) => line.by.kind !== "you" && line.at >= step.after.updatedAt && !ownLine(line));
  };

  /** For a repeating task just marked done: " The next one is due Mon, Nov 16 (...)." from its trail, without its number, or "". */
  const nextSaid = async (task: Task): Promise<string> => {
    if (task.repeat === null) return "";
    const now = await shell.api.detail(task.id);
    const said = now ? nextMade(task, now.trail) : null;
    return said === null ? "" : ` ${withoutNumbers(said)}`;
  };

  /** After undo brought back a repeating task: " Its next one was taken back too." (or that it stays), from its trail, or "". */
  const undoneSaid = async (task: Task): Promise<string> => {
    const now = await shell.api.detail(task.id);
    const said = now ? nextUndone(task, now.trail) : null;
    return said === null ? "" : ` ${withoutNumbers(said)}`;
  };

  /** The change that takes a step back, or null when nothing of it is left as this window made it. */
  const reverse = async (step: Exclude<Step, { op: "move" | "review" }>): Promise<Change | null> => {
    switch (step.op) {
      case "add":
        return (await movedOn(step)) ? null : { op: "drop", id: step.id };
      case "status":
        if (await movedOn(step)) return null;
        if (step.was === "done") return { op: "finish", id: step.id };
        if (step.was === "dropped") return { op: "drop", id: step.id };
        // Undoing a finish: the next one it made goes too, unless someone touched it (the store decides, under its lock).
        if (step.after.status === "done") return { op: "restore", id: step.id, inProgress: step.was === "in_progress", takeBackNext: true };
        return { op: "restore", id: step.id, inProgress: step.was === "in_progress" };
      case "update": {
        const now = await shell.api.detail(step.id);
        if (!now) return null;
        const changes: TaskChanges = {};
        for (const part of step.parts) {
          if (same(now.task[part], step.after[part])) Object.assign(changes, { [part]: step.before[part] });
        }
        return Object.keys(changes).length > 0 ? { op: "update", id: step.id, changes } : null;
      }
    }
  };

  /**
   * The task that came just after `was` in its day, before its due day
   * changed (null: it was last), read once the change is in: the change
   * moved only this task, so the rest of its old day is as it was. In the
   * order the store keeps a day: position, then ID (store, moveTask).
   */
  const nextInDay = async (was: Task): Promise<TaskId | null> => {
    const all = await shell.api.view({ tab: "tasks", whose: "all", showDeferred: true }, true);
    const after = all.groups
      .flatMap((g) => g.rows)
      .filter((r) => r.id !== was.id && r.due === was.due && (r.position > was.position || (r.position === was.position && r.id > was.id)))
      .sort((a, b) => a.position - b.position || a.id - b.id);
    return after[0]?.id ?? null;
  };

  const runAs = async (seq: number, what: string | ((task: Task) => string), changes: Change[], anchor: TaskId | null): Promise<ChangeResult | null> => {
    const steps: Step[] = [];
    let last: ChangeResult | null = null;
    let made: Task | null = null;
    for (const change of changes) {
      last = await shell.api.change(change);
      if (!last.ok) {
        shell.say(last.message, "failed");
        break;
      }
      made = last.task;
      const step = stepOf(change, last, anchor);
      if (step) steps.push(step);
      // A due-day change puts the task at the top of its new day. Its undo
      // takes the path a drag's does: back to its day, then back before the
      // task it was just before (make-better M-12). A drag names that task itself.
      const open = (task: Task) => task.status === "open" || task.status === "in_progress";
      if (step?.op === "update" && step.parts.includes("due") && open(step.before) && !changes.some((c) => c.op === "move")) {
        steps.push({ op: "move", id: step.id, anchor: await nextInDay(step.before), day: step.before.due });
      }
    }
    // What was made before a refusal is still undone in one go.
    if (steps.length > 0 && made) push({ seq, what: typeof what === "string" ? what : what(made), name: named(made.title), steps });
    await shell.reload();
    return last;
  };

  /** Take back one change the window made. */
  const undoEntry = async (entry: Entry): Promise<void> => {
    if (entry.cant !== undefined) return shell.say(entry.cant);
    try {
      const looked = entry.steps.find((s) => s.op === "review");
      if (looked) return await undoReview(entry, looked);
      // Dates and status first, so a task moved onto another day is back on its old day before it goes back to its place.
      const back = entry.steps.filter((s): s is Exclude<Step, { op: "move" | "review" }> => s.op !== "move" && s.op !== "review").reverse();
      // With a status step (Reopen: bring back, then Who), every step's
      // reverse is worked out before anything changes: if the status can't
      // be taken back, none of it is, so it is never half undone (B8R-1).
      const ahead = back.some((s) => s.op === "status") ? await Promise.all(back.map(reverse)) : null;
      if (ahead && back.some((s, i) => s.op === "status" && ahead[i] === null)) {
        shell.say(`Nothing to undo: ${entry.name} has changed since.`);
        return;
      }
      let undone = false;
      let also = "";
      /** What wasn't put back: a hand-off the change called off (M-6), said once. */
      let stillOff = "";
      for (const [i, step] of back.entries()) {
        const change = ahead ? (ahead[i] ?? null) : await reverse(step);
        if (change === null) continue;
        const result = await shell.api.change(change);
        if (!result.ok) {
          shell.say(result.message, "failed");
          return;
        }
        undone = true;
        if (change.op === "restore" && change.takeBackNext) also += await undoneSaid(result.task);
        const agent = calledOff(step);
        if (agent !== null && result.task.handoffAt === null && stillOff === "") stillOff = ` ${handoffStillOff(label(agent))}`;
      }
      also += stillOff;
      for (const step of entry.steps) {
        if (step.op !== "move") continue;
        // Its old neighbour may be done or on another day by now: then it stays where it is.
        // So does a task whose due day wasn't put back (someone changed it since).
        if (step.day !== undefined && (await shell.api.detail(step.id))?.task.due !== step.day) continue;
        const result = await shell.api.change({ op: "move", id: step.id, before: step.anchor });
        if (result.ok) undone = true;
      }
      shell.say(undone ? `Undid ${entry.what}.${also}` : `Nothing to undo: ${entry.name} has changed since.`);
    } finally {
      await shell.reload();
    }
  };

  const finishAs = async (seq: number, task: Named): Promise<boolean> => {
    const result = await runAs(seq, `marking ${named(task.title)} done`, [{ op: "finish", id: task.id }], null);
    if (result?.ok) {
      const words = `Marked ${named(result.task.title)} done.${await nextSaid(result.task)}`;
      shell.say(words, "worked", offerFor(stack.find((e) => e.seq === seq)));
    }
    return result?.ok === true;
  };

  const edits: Edits = {
    today: () => shell.state.view?.today ?? todayOf(new Date()),
    region: () => shell.state.view?.region || undefined,

    run(what, changes, anchor = null) {
      const seq = nextSeq();
      const going = runAs(seq, what, changes, anchor);
      track(seq, going.then((result) => result?.ok === true));
      // The notice the caller says on this answer, in this turn, is about this change: it gets Undo.
      return going.then((result) => {
        justMade(seq);
        return result;
      });
    },

    async undo() {
      if (undoing) return;
      withdraw();
      undoing = true;
      try {
        // What the person did before pressing it may still be on its way: undo takes back the latest of it, once it is in (R-4).
        const pressed = sent;
        const waiting = [...onTheirWay].filter(([seq]) => seq <= pressed);
        const made = await Promise.all(waiting.map(([, going]) => going));
        const at = stack.findLastIndex((e) => e.seq <= pressed);
        const latest = waiting.reduce((most, [seq], i) => (seq > most.seq ? { seq, made: made[i]! } : most), { seq: 0, made: true });
        // The latest wasn't made (refused, or the file stayed busy): nothing older is taken back in its place.
        if (!latest.made && latest.seq > (stack[at]?.seq ?? 0)) return shell.say(LAST_NOT_MADE);
        if (at < 0) return shell.say("Nothing to undo.");
        const [entry] = stack.splice(at, 1);
        await undoEntry(entry!);
      } finally {
        undoing = false;
      }
    },

    finish(task) {
      const seq = nextSeq();
      const going = finishAs(seq, task);
      track(seq, going);
      return going.then(() => undefined);
    },
    tick(task) {
      const seq = nextSeq();
      const finished = finishAs(seq, task);
      track(seq, finished);
      return {
        finished,
        async takeBack() {
          await finished.catch(() => false);
          // Not made, or already undone: nothing to take back.
          const at = stack.findIndex((e) => e.seq === seq);
          if (at < 0) return;
          withdraw();
          const [entry] = stack.splice(at, 1);
          await undoEntry(entry!);
        },
      };
    },
    cantUndo(act, words) {
      const seq = nextSeq();
      track(
        seq,
        act.then((result) => {
          const said = words(result);
          if (said !== null) push({ seq, what: "", name: "", steps: [], cant: said });
          return said !== null;
        }),
      );
      return act;
    },
    async drop(task) {
      const result = await edits.run(`dropping ${named(task.title)}`, [{ op: "drop", id: task.id }]);
      if (result?.ok) shell.say(`Dropped ${named(result.task.title)}. It is in Done, where you can bring it back.`);
    },
    async restore(task) {
      const result = await edits.run(`bringing back ${named(task.title)}`, [{ op: "restore", id: task.id }]);
      if (result?.ok) shell.say(`Brought back ${named(result.task.title)}.`);
    },
    async deferTo(task, day) {
      const result = await edits.run(`deferring ${named(task.title)}`, [{ op: "update", id: task.id, changes: { deferUntil: day } }]);
      if (!result?.ok) return;
      // Where it went, and whether it comes back past due (Batch 10, F-4 and F-38).
      shell.say(deferredWords(result.task, edits.today()) ?? `Deferred ${named(result.task.title)}.`);
    },
    async review(action, task) {
      const seq = nextSeq();
      const going = shell.api.review(action);
      track(seq, going.then((result) => result.ok));
      const result = await going;
      let entry: Entry | undefined;
      if (result.ok && result.looked && result.looked.length > 0) {
        const drawn = new Set(action.op === "clear-all" ? action.ids : [action.id]);
        const shown = result.looked.map((l) => l.id).filter((id) => drawn.has(id));
        const name = clearingWhat(shown.length, task);
        entry = { seq, what: `clearing ${name}`, name: task ? name : "each of them", steps: [{ op: "review", looked: result.looked, shown }] };
        push(entry);
      }
      if (result.message) shell.say(result.message, result.ok ? "worked" : "failed", offerFor(entry));
      await shell.reload();
      return result;
    },
  };
  installed = edits;
  return edits;
}
