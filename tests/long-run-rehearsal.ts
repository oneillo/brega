// A stretch of a person's use, rehearsed in minutes (roadmap Batch 6, item 3).
//
// One store on a throwaway data folder, with a clock the rehearsal sets. Day
// by day, at the hours the person would: each morning the app makes its copy, and
// the person approves or dismisses what agents made, looks at some of what they
// finished, ticks off their repeating tasks, finishes, drops and defers; at
// noon adds tasks and hands some to agents (some days more than the
// daily cap); in the evening finishes a few more and brings one back.
// Every hour the hand-off run (src/launch/handoffs.ts, as the heartbeat
// calls it) starts what is due, with a stand-in for Rex and Claude: a
// started agent does its work at a later hour through the store, as its
// connector would, then its tab closes. Some finish, some hand back, some
// quit and are tried again, some add a task that waits for the person's OK, some
// tabs never open. A stretch of days the person is away, with nothing new handed
// off, shows Review's "Finished by agents" emptying by itself.
//
// Each morning it checks, against its own calendar (long-run-clock.ts) and
// its own record of what happened, never the store's functions:
// - groups: every open task is in the group the spec's table puts it in;
// - short: the list the window opens on (Mine, deferred hidden) holds only
//   the person's own tasks that are not deferred, with the right counts;
// - repeats: each repeating task has exactly one next one, on the day its
//   rule names (the 31st keeps its day, Feb 29 too);
// - copies: at most 14, the newest ones, today's among them, nothing half made;
// - handoffs: never more started in a day than the cap, and a due one is
//   left waiting only when the day's cap is used;
// - review: "Finished by agents" holds exactly what agents finished in the
//   last 14 days that the person hasn't looked at;
// - kept: the number of tasks and of trail lines never falls (the
//   database's own rules refuse a delete).
// What breaks is written down (the first few of each kind) rather than
// thrown, so one flaw can't hide another, and the tests say which held.

import { assertLosAngeles, at, daysBetween, hoursIn, localDay, midnight, monthLength, partsOf, plusDays, weekdayOf, type Day } from "./long-run-clock.ts";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readdirSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test, { before } from "node:test";
import { DatabaseSync } from "node:sqlite";
import { keepDailyCopies } from "../src/main/copies.ts";
import { buildView } from "../src/main/views.ts";
import { HANDOFFS_PER_DAY, HANDOFF_STARTER, startDueHandoffs, type Launcher } from "../src/launch/handoffs.ts";
import type { LaunchSetup, StartResult } from "../src/launch/index.ts";
import { approveTask } from "../src/store/approve.ts";
import { clearAllLooked, markLooked } from "../src/store/review.ts";
import { copiesFolder, databaseFile, openStore, StoreError, type Actor, type RepeatRule, type SessionRecord, type Store, type Task, type TaskId } from "../src/store/index.ts";
import { dayFromWords, nextWeek } from "../src/renderer/edit/days.ts";
import type { GroupKey } from "../src/window/contract.ts";
import { removeQuietly, SCRATCH_PREFIX } from "./helpers/scratch.ts";
import { fakeClock } from "./helpers/store-setup.ts";

export const KINDS = ["groups", "short", "repeats", "copies", "handoffs", "review", "kept"] as const;
export type Kind = (typeof KINDS)[number];

export interface RehearsalOptions {
  /** The first day. */
  from: Day;
  /** How many days. */
  days: number;
  /** Tasks the person adds on a day they are in (besides repeats and what agents add). */
  addsPerDay: number;
  /** Days the person is away, counted from the first (day index and length): nothing done by them, nothing new handed off. */
  away?: { from: number; days: number };
  /** Every so many days, more hand-offs come due than the cap. */
  burstEvery?: number;
  seed?: number;
  /** Progress, once a month. */
  log?: (line: string) => void;
}

export interface Numbers {
  days: number;
  clockChanges: Day[];
  tasksMade: number;
  byAgents: number;
  finished: number;
  dropped: number;
  restored: number;
  deferred: number;
  repeatsTicked: number;
  nextOnesMade: number;
  approved: number;
  dismissed: number;
  looked: number;
  handedOff: number;
  handoffSessions: number;
  windowStarts: number;
  mostHandoffsInADay: number;
  daysAtCap: number;
  /** The longest a hand-off waited past its start time, because of the cap. */
  longestWaitHours: number;
  triedAgain: number;
  mostCopies: number;
  mostInReview: number;
  reviewEmptiedOn: Day | null;
  /** The most tasks in Past due and Today on Mine on any morning: the list behind "N more". */
  longestMorning: number;
  mostOpen: number;
  trailLines: number;
  fileBytes: number;
  copiesBytes: number;
  slowestViewMs: number;
  slowestTickMs: number;
  ms: number;
}

export interface Rehearsal {
  /** Each repeating task: its rule in words, and every due day it had, the first one included. */
  repeats: { title: string; words: string; dues: Day[] }[];
  /** What broke, by kind: the first few of each, with the day. */
  broken: Record<Kind, string[]>;
  /** How many broke of each kind, all told. */
  brokenCount: Record<Kind, number>;
  numbers: Numbers;
}

const YOU: Actor = { kind: "you", via: "window" };
const CLI: Actor = { kind: "you", via: "command line" };
const OWN: Actor = { kind: "own session", via: "connector" };
const AGENTS = ["writer", "trainer", "money-helper"];
const SETUP: LaunchSetup = { rex: "/stand-in/rex", claude: "/stand-in/claude", dataFolder: "/stand-in/data" };
const KEEP_BROKEN = 12;

/** A small seeded random number source, so a run is the same every time. */
function randomFrom(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** The group the spec's table puts a task in on `today` (spec, "Tasks"), worked out here on the test's own calendar. */
export function expectedGroup(task: Pick<Task, "due" | "deferUntil">, today: Day): GroupKey {
  const tomorrow = plusDays(today, 1);
  if (task.due !== null) {
    if (task.due < today) return "past_due";
    if (task.due === today) return "today";
    return task.due === tomorrow ? "tomorrow" : "upcoming";
  }
  if (task.deferUntil !== null) {
    // No due day: shown once its defer day has come, under Today; until then, where it will be.
    if (task.deferUntil <= today) return "today";
    return task.deferUntil === tomorrow ? "tomorrow" : "upcoming";
  }
  return "no_date";
}

/** A repeating task the person keeps, and what the rehearsal knows of it. */
interface Series {
  title: string;
  rule: RepeatRule;
  words: string;
  /** Whether the rule's day falls on `day`, on the test's own calendar. */
  occurs: (day: Day) => boolean;
  /** Days from the defer day to the due day, or null. */
  deferGap: number | null;
  /** How likely the person ticks it off on a morning, given its due day and today. */
  tick: (due: Day, today: Day, random: () => number) => boolean;
  firstDue: Day;
  current: TaskId;
  due: Day;
  dues: Day[];
}

/** The first day after both `previous` and `today` on which the rule falls: the next one's due day. */
export function expectedNext(occurs: (day: Day) => boolean, previous: Day, today: Day): Day {
  let day = plusDays(previous > today ? previous : today, 1);
  for (let i = 0; i < 1500 && !occurs(day); i++) day = plusDays(day, 1);
  return day;
}

/** Monthly on day `n`: that day, or the month's last day when it is shorter. */
export const monthlyOn = (n: number) => (day: Day) => {
  const [y, m, d] = partsOf(day);
  return d === Math.min(n, monthLength(y, m));
};

/** Yearly on month `month`, day `n`: that day, or the month's last day when it is shorter (Feb 29 in a short year is Feb 28). */
export const yearlyOn = (month: number, n: number) => (day: Day) => {
  const [y, m, d] = partsOf(day);
  return m === month && d === Math.min(n, monthLength(y, m));
};

/** The latest day before `day` that is a 31st. */
function last31stBefore(day: Day): Day {
  let d = plusDays(day, -1);
  while (partsOf(d)[2] !== 31) d = plusDays(d, -1);
  return d;
}

function firstOnOrAfter(day: Day, occurs: (d: Day) => boolean): Day {
  let d = day;
  while (!occurs(d)) d = plusDays(d, 1);
  return d;
}

/** A stand-in for Rex and a Claude session: its tab, and what its agent does at a later hour. */
interface Pane {
  session: SessionRecord;
  open: boolean;
  startedAt: number;
  long: boolean;
}

export async function rehearse(folder: string, options: RehearsalOptions): Promise<Rehearsal> {
  assertLosAngeles();
  const began = performance.now();
  const random = randomFrom(options.seed ?? 20271111);
  const chance = (p: number) => random() < p;
  const pick = <T>(list: readonly T[]): T => list[Math.floor(random() * list.length)]!;
  const lastDay = plusDays(options.from, options.days - 1);

  const broken = Object.fromEntries(KINDS.map((k) => [k, [] as string[]])) as Record<Kind, string[]>;
  const brokenCount = Object.fromEntries(KINDS.map((k) => [k, 0])) as Record<Kind, number>;
  const n: Numbers = {
    days: options.days,
    clockChanges: [],
    tasksMade: 0,
    byAgents: 0,
    finished: 0,
    dropped: 0,
    restored: 0,
    deferred: 0,
    repeatsTicked: 0,
    nextOnesMade: 0,
    approved: 0,
    dismissed: 0,
    looked: 0,
    handedOff: 0,
    handoffSessions: 0,
    windowStarts: 0,
    mostHandoffsInADay: 0,
    daysAtCap: 0,
    longestWaitHours: 0,
    triedAgain: 0,
    mostCopies: 0,
    mostInReview: 0,
    reviewEmptiedOn: null,
    longestMorning: 0,
    mostOpen: 0,
    trailLines: 0,
    fileBytes: 0,
    copiesBytes: 0,
    slowestViewMs: 0,
    slowestTickMs: 0,
    ms: 0,
  };
  let today: Day = options.from;
  const fail = (kind: Kind, what: string) => {
    brokenCount[kind]++;
    if (broken[kind].length < KEEP_BROKEN) broken[kind].push(`${today}: ${what}`);
  };

  const clock = fakeClock(at(options.from, 0, 0));
  const file = databaseFile(folder);
  const copiesAt = copiesFolder(folder);
  const store: Store = openStore(file, { now: clock });
  // The test's own look at the file, past the store: counts only.
  const look = new DatabaseSync(file, { timeout: 10_000 });
  const copies = keepDailyCopies(store, { clock, everyMs: 2_000_000_000, log: (line) => fail("copies", line) });

  /** What agents finished or dropped and the person hasn't looked at: the day each was finished. */
  const forReview = new Map<TaskId, Day>();
  /** Hand-off sessions started, by day. */
  const startedOn = new Map<Day, number>();
  const panes = new Map<number, Pane>();
  let tick = 0;
  let lastTrail = 0;

  const count = (sql: string) => Number((look.prepare(sql).get() as { n: number }).n);
  const made = (task: Task) => {
    n.tasksMade++;
    return task;
  };
  /** An agent finished or dropped a task: it is in front of the person. */
  const agentFinished = (id: TaskId) => forReview.set(id, localDay(clock()));

  // The person's repeating tasks, made on the first morning.
  const series: Series[] = [];
  const addSeries = (s: Omit<Series, "current" | "due" | "dues" | "deferGap">, deferGap: number | null = null) => {
    const task = made(
      store.addTask(YOU, { title: s.title, due: s.firstDue, deferUntil: deferGap === null ? null : plusDays(s.firstDue, -deferGap), repeat: s.rule }),
    );
    series.push({ ...s, deferGap, current: task.id, due: s.firstDue, dues: [s.firstDue] });
  };

  // The stand-in for Rex and Claude, at the launcher's edge: the store's
  // record and its tab, as src/launch/index.ts makes them.
  const launcher: Launcher = {
    // Its claude is a made-up path, so usage is never read; low if it were.
    usage: async () => ({ week: 0, fiveHours: 0 }),
    async start(s, _setup, actor, taskId, agent, opts): Promise<StartResult> {
      let session: SessionRecord;
      try {
        session = s.startSession(actor, taskId, agent, opts).session;
      } catch (error) {
        if (error instanceof StoreError) return { ok: false, code: error.code, message: error.message };
        throw error;
      }
      if (opts.handoff) startedOn.set(today, (startedOn.get(today) ?? 0) + 1);
      if (chance(0.04)) {
        s.endSession({ kind: "app", why: "its tab in Rex never opened" }, session.id);
        return { ok: false, code: "failed", message: "Rex couldn't open a tab for it.", reason: "Rex couldn't open a tab for it." };
      }
      const placed = s.setSessionPlace(actor, session.id, `block:stand-in-${session.id}`);
      panes.set(session.id, { session: placed, open: true, startedAt: tick, long: false });
      return { ok: true, session: placed };
    },
    async endGone(s) {
      const ended: SessionRecord[] = [];
      for (const [id, pane] of panes) {
        if (pane.open) continue;
        panes.delete(id);
        const record = s.endSession({ kind: "app", why: "its tab in Rex is gone" }, id);
        if (record.endedUnfinished) n.triedAgain++;
        ended.push(record);
      }
      return ended;
    },
  };

  /** Each started agent does its work an hour or more after it started, then its tab closes. */
  const agentsAct = () => {
    for (const pane of panes.values()) {
      if (!pane.open || pane.startedAt === tick) continue;
      const { session } = pane;
      const as: Actor = { kind: "started session", via: "connector", session };
      const id = session.taskId;
      try {
        const r = random();
        if (r < 0.6 || (pane.long && r < 0.9)) {
          store.addTrailLine(as, id, "Read the notes and the trail, then did the work.");
          store.finishTask(as, id, "Did it: the details are in the trail.");
          agentFinished(id);
          n.finished++;
        } else if (r < 0.7) {
          store.handBack(as, id, "It needs a decision only you can make.");
        } else if (r < 0.8) {
          // It stops without finishing: the tab closes and the task goes back.
        } else if (r < 0.9) {
          made(store.addTask(as, { title: `Follow up on T-${id} (from ${session.agent})`, notes: "Found while doing the task." }));
          n.byAgents++;
          store.finishTask(as, id, "Did it, and added a follow-up for you to look at.");
          agentFinished(id);
          n.finished++;
        } else {
          pane.long = true;
          continue; // Still at it: it works on through the next hour.
        }
      } catch (error) {
        fail("kept", `the stand-in ${session.agent} on T-${id} was refused: ${(error as Error).message}`);
      }
      pane.open = false;
    }
  };

  const runTick = async () => {
    const t0 = performance.now();
    tick++;
    agentsAct();
    const run = await startDueHandoffs(store, () => SETUP, launcher);
    n.handoffSessions += run.started.length;
    for (const { task, session } of run.started) {
      if (task.handoffAt !== null) n.longestWaitHours = Math.max(n.longestWaitHours, (Date.parse(session.startedAt) - Date.parse(task.handoffAt)) / 3_600_000);
    }
    // The cap, on the store's own records since midnight: never more, and a
    // due hand-off is held back only once it is reached (or its start just failed).
    const since = store.sessions(YOU, { handoff: true, startedSince: midnight(today).toISOString(), limit: 1000 }).length;
    if (since > HANDOFFS_PER_DAY) fail("handoffs", `${since} hand-off sessions started since midnight, more than ${HANDOFFS_PER_DAY}`);
    const failedNow = new Set(run.failed.map((f) => f.task.id));
    for (const task of store.handoffsDue(HANDOFF_STARTER)) {
      if (!failedNow.has(task.id) && since < HANDOFFS_PER_DAY) fail("handoffs", `${task.ref} is due and wasn't started, with ${since} started today`);
    }
    n.slowestTickMs = Math.max(n.slowestTickMs, performance.now() - t0);
  };

  /** The person's own open tasks today, not deferred and not waiting: what they work through. */
  const mine = () => store.listTasks(YOU, { who: null, waiting: false, limit: 1000 }).filter((t) => t.status === "open");

  const tickSeries = (s: Series, actor: Actor) => {
    const previous = s.due;
    const done = store.finishTask(actor, s.current, actor.kind === "own session" ? "Done." : undefined);
    if (actor.kind === "own session") agentFinished(done.id);
    n.repeatsTicked++;
    const open = store.listTasks(YOU, { text: s.title, deferred: true, limit: 10 }).filter((t) => t.title === s.title);
    if (open.length !== 1) {
      fail("repeats", `${s.title} (${s.words}) done: ${open.length} next ones, not 1`);
      if (open.length === 0) return;
    }
    const next = open[0]!;
    n.nextOnesMade++;
    n.tasksMade++;
    const due = expectedNext(s.occurs, previous, today);
    if (next.due !== due) fail("repeats", `${s.title} (${s.words}) was due ${previous}, done ${today}: the next one is due ${next.due}, and should be ${due}`);
    const defer = s.deferGap === null ? null : plusDays(due, -s.deferGap);
    if (s.deferGap !== null && next.due === due && next.deferUntil !== defer) {
      fail("repeats", `${s.title} (${s.words}): the next one is deferred until ${next.deferUntil}, and should be ${defer}`);
    }
    if (next.who !== null || next.toReview || next.waitingForOk) fail("repeats", `${s.title}: the next one isn't simply the person's`);
    s.current = next.id;
    s.due = next.due ?? due;
    s.dues.push(s.due);
  };

  const morning = () => {
    // What agents made with nobody watching: most approved, the rest dismissed.
    for (const task of store.listTasks(YOU, { waiting: true, deferred: true, limit: 1000 })) {
      if (chance(0.65)) {
        approveTask(store, YOU, task.id);
        n.approved++;
      } else {
        store.dropTask(YOU, task.id);
        n.dismissed++;
        n.dropped++;
      }
    }
    // What agents finished: the person says "Looks good" to some, now and then "Clear all", and leaves the rest.
    if (chance(0.04)) {
      n.looked += clearAllLooked(store, YOU).shown;
      forReview.clear();
    } else {
      for (const id of [...forReview.keys()]) {
        if (daysBetween(forReview.get(id)!, today) >= 14 || !chance(0.3)) continue;
        markLooked(store, YOU, id);
        forReview.delete(id);
        n.looked++;
      }
    }
    // The person's repeating tasks, mostly on their day, sometimes late, the rent sometimes early.
    for (const s of series) {
      if (s.tick(s.due, today, random)) tickSeries(s, chance(0.1) ? CLI : chance(0.05) ? OWN : YOU);
    }
    // The person's list: finish, drop or defer what is due, and now and then something with no date.
    const repeating = new Set(series.map((s) => s.current));
    for (const task of mine()) {
      if (repeating.has(task.id)) continue;
      const group = expectedGroup(task, today);
      const r = random();
      if (group === "past_due" || group === "today") {
        if (r < 0.45) {
          store.finishTask(chance(0.1) ? CLI : YOU, task.id);
          n.finished++;
        } else if (r < 0.52) {
          store.dropTask(YOU, task.id);
          n.dropped++;
        } else if (r < 0.62) {
          store.updateTask(YOU, task.id, { deferUntil: dayFromWords("tomorrow", today)! });
          n.deferred++;
        } else if (r < 0.67) {
          store.updateTask(YOU, task.id, { deferUntil: nextWeek(today) });
          n.deferred++;
        }
      } else if (group === "no_date" && r < 0.06) {
        if (chance(0.7)) {
          store.finishTask(YOU, task.id);
          n.finished++;
        } else {
          store.dropTask(YOU, task.id);
          n.dropped++;
        }
      }
    }
    // A task the person gave an agent but didn't hand off: now and then they do.
    const assigned = store.listTasks(YOU, { waiting: false, limit: 1000 }).filter((t) => t.who !== null && t.status === "open" && t.handoffAt === null);
    if (assigned.length > 0 && chance(0.3)) {
      const task = pick(assigned);
      store.handOff(YOU, task.id, task.who!);
      n.handedOff++;
    }
  };

  const noon = (index: number) => {
    const adds = Math.max(1, options.addsPerDay + Math.floor(random() * 3) - 1);
    for (let i = 0; i < adds; i++) {
      const r = random();
      const title = `Day ${index + 1}, task ${i + 1}: ${pick(["call", "email", "buy", "fix", "read", "plan", "book", "send"])} ${pick(["the bank", "Mom", "the dentist", "a gift", "the gutters", "tickets", "the report", "the car"])}`;
      const days =
        r < 0.3 ? {} :
        r < 0.45 ? { due: today } :
        r < 0.58 ? { due: plusDays(today, 1) } :
        r < 0.8 ? { due: plusDays(today, 2 + Math.floor(random() * 30)) } :
        r < 0.9 ? { deferUntil: plusDays(today, 1 + Math.floor(random() * 10)) } :
        { deferUntil: plusDays(today, 1 + Math.floor(random() * 5)), due: plusDays(today, 6 + Math.floor(random() * 10)) };
      const who = chance(0.08) ? pick(AGENTS) : null;
      made(store.addTask(chance(0.1) ? CLI : YOU, { title, notes: chance(0.3) ? "Some notes for whoever does it." : "", ...days, who }));
    }
    // An agent in a session the person started themselves adds a task for them now and then, and finishes one.
    if (chance(0.25)) {
      made(store.addTask(OWN, { title: `Day ${index + 1}: a note from a session of yours`, due: plusDays(today, 2) }));
      n.byAgents++;
    }
    const own = mine();
    if (own.length > 0 && chance(0.2)) {
      const task = pick(own);
      if (!series.some((s) => s.current === task.id)) {
        store.finishTask(OWN, task.id, "Done in a session you started.");
        agentFinished(task.id);
        n.finished++;
      }
    }
    // Hand-offs: one or two a day, now, this afternoon or tomorrow morning; some days a burst past the cap.
    const handOffs = (options.burstEvery && index % options.burstEvery === options.burstEvery - 1 ? HANDOFFS_PER_DAY + 4 : 0) + 1 + Math.floor(random() * 2);
    for (let i = 0; i < handOffs; i++) {
      const task = made(store.addTask(YOU, { title: `Day ${index + 1}, for an agent ${i + 1}`, notes: "Do this and say what you did." }));
      const r = random();
      const when = i >= 2 || r < 0.4 ? undefined : r < 0.7 ? at(today, 15, 0) : at(plusDays(today, 1), 9, 0);
      store.handOff(YOU, task.id, pick(AGENTS), when);
      n.handedOff++;
    }
    // Start in the window, on one of the person's tasks, every few days: a session they watch.
    if (index % 3 === 0) {
      const candidates = mine().filter((t) => !series.some((s) => s.current === t.id));
      if (candidates.length > 0) {
        const task = pick(candidates);
        const { session } = store.startSession(YOU, task.id, pick(AGENTS));
        panes.set(session.id, { session, open: true, startedAt: tick, long: false });
        n.windowStarts++;
      }
    }
  };

  const evening = () => {
    const own = mine().filter((t) => !series.some((s) => s.current === t.id));
    for (const task of own.slice(0, 3)) {
      if (expectedGroup(task, today) === "today" && chance(0.5)) {
        store.finishTask(YOU, task.id);
        n.finished++;
      }
    }
    // Now and then the person brings back something they dropped or finished.
    if (chance(0.12)) {
      const finished = store.listTasks(YOU, { status: ["done", "dropped"], order: "finished", limit: 20 }).filter(
        (t) => t.repeat === null && !t.waitingForOk,
      );
      if (finished.length > 0) {
        const task = pick(finished);
        store.restoreTask(YOU, task.id);
        forReview.delete(task.id);
        n.restored++;
      }
    }
  };

  /** The morning's checks: everything the window and Review show, against the test's own reckoning. */
  const check = (index: number) => {
    const now = clock();
    // Groups: every open task, deferred too, where the spec's table puts it.
    const t0 = performance.now();
    const all = buildView(store, YOU, { tab: "tasks", whose: "all", showDeferred: true }, now);
    n.slowestViewMs = Math.max(n.slowestViewMs, performance.now() - t0);
    const open = store.listTasks(YOU, { status: ["open", "in_progress"], deferred: true, waiting: false, limit: 1000 });
    const inFile = count("SELECT count(*) AS n FROM tasks WHERE status IN ('open', 'in_progress') AND waiting_for_ok = 0");
    if (open.length !== inFile) fail("groups", `${inFile} open tasks in the file, ${open.length} listed`);
    n.mostOpen = Math.max(n.mostOpen, open.length);
    if (all.today !== today) fail("groups", `the window's today is ${all.today}`);
    const shown = new Map<number, GroupKey>();
    for (const g of all.groups) for (const row of g.rows) shown.set(row.id, g.key);
    for (const task of open) {
      const want = expectedGroup(task, today);
      const got = shown.get(task.id);
      if (got !== want) fail("groups", `${task.ref} (due ${task.due}, deferred until ${task.deferUntil}) is in ${got ?? "no group"}, and should be in ${want}`);
    }
    if (shown.size !== open.length) fail("groups", `the window shows ${shown.size} tasks of ${open.length}`);

    // Short: the list it opens on.
    const first = buildView(store, YOU, { tab: "tasks", whose: "mine", showDeferred: false }, now);
    const mineNow = open.filter((t) => t.who === null && !(t.deferUntil !== null && t.deferUntil > today));
    const rows = first.groups.flatMap((g) => g.rows);
    if (rows.some((r) => r.who !== null || r.deferred || r.waitingForOk)) fail("short", "the list it opens on holds a task that isn't the person's, is deferred, or waits for their OK");
    if (rows.length !== mineNow.length || first.whoseCounts.mine !== mineNow.length) {
      fail("short", `Mine shows ${rows.length} tasks and counts ${first.whoseCounts.mine}, and should have ${mineNow.length}`);
    }
    const size = (key: GroupKey) => first.groups.find((g) => g.key === key)?.rows.length ?? 0;
    const morningLength = size("past_due") + size("today");
    n.longestMorning = Math.max(n.longestMorning, morningLength);

    // Repeats: each has exactly one next one waiting.
    for (const s of series) {
      const live = open.filter((t) => t.title === s.title);
      if (live.length !== 1) fail("repeats", `${s.title} has ${live.length} open tasks, not 1`);
    }

    // Copies: at most 14, the newest, today's among them, nothing half made.
    const names = existsSync(copiesAt) ? readdirSync(copiesAt).sort() : [];
    const want = Array.from({ length: Math.min(14, index + 1) }, (_, i) => `tasks-${plusDays(today, i - Math.min(14, index + 1) + 1)}.db`);
    if (JSON.stringify(names) !== JSON.stringify(want)) fail("copies", `the copies are ${names.join(", ")}, and should be ${want.join(", ")}`);
    n.mostCopies = Math.max(n.mostCopies, names.length);

    // Review: what agents finished in the last 14 days that the person hasn't looked at, no more and no less.
    const review = buildView(store, YOU, { tab: "review" }, now);
    const finished = new Set(review.groups.find((g) => g.key === "finished")!.rows.map((r) => r.id));
    const expected = new Set([...forReview].filter(([, day]) => daysBetween(day, today) < 14).map(([id]) => id));
    for (const id of expected) if (!finished.has(id)) fail("review", `T-${id}, finished by an agent on ${forReview.get(id)}, isn't in Review`);
    for (const id of finished) if (!expected.has(id)) fail("review", `T-${id} is in Review, and shouldn't be`);
    n.mostInReview = Math.max(n.mostInReview, finished.size);
    const awayDay = options.away && index >= options.away.from && index < options.away.from + options.away.days;
    if (awayDay && finished.size === 0 && n.reviewEmptiedOn === null) n.reviewEmptiedOn = today;

    // Kept: every task made is in the file, and the trail only grows.
    const tasks = count("SELECT count(*) AS n FROM tasks");
    if (tasks !== n.tasksMade) fail("kept", `${tasks} tasks in the file, ${n.tasksMade} made`);
    const lines = count("SELECT count(*) AS n FROM trail");
    if (lines < lastTrail) fail("kept", `the trail went from ${lastTrail} lines to ${lines}`);
    lastTrail = lines;
  };

  /** The day's hand-offs, once it is over. */
  const endOfDay = () => {
    const started = startedOn.get(today) ?? 0;
    n.mostHandoffsInADay = Math.max(n.mostHandoffsInADay, started);
    if (started === HANDOFFS_PER_DAY) n.daysAtCap++;
    if (started > HANDOFFS_PER_DAY) fail("handoffs", `${started} hand-off sessions started, more than ${HANDOFFS_PER_DAY}`);
  };

  try {
    for (let index = 0; index < options.days; index++) {
      today = plusDays(options.from, index);
      if (hoursIn(today) !== 24) n.clockChanges.push(today);
      const away = options.away !== undefined && index >= options.away.from && index < options.away.from + options.away.days;
      // Every hour on the half hour the hand-off run; at 8, 12 and 21 the person. A time the clocks skip comes out an hour later.
      const steps: { at: Date; what: "tick" | "morning" | "noon" | "evening" }[] = [];
      for (let h = 0; h < 24; h++) steps.push({ at: at(today, h, 30), what: "tick" });
      steps.push({ at: at(today, 8, 0), what: "morning" }, { at: at(today, 12, 10), what: "noon" }, { at: at(today, 21, 10), what: "evening" });
      steps.sort((a, b) => a.at.getTime() - b.at.getTime());
      let last = clock().getTime();
      for (const step of steps) {
        if (step.at.getTime() <= last) continue; // The hour the clocks skip, met twice.
        last = step.at.getTime();
        clock.set(step.at);
        if (localDay(clock()) !== today) continue;
        copies.check();
        if (step.what === "tick") {
          await runTick();
        } else if (step.what === "morning") {
          if (index === 0) {
            const vitamins = "Take the vitamins";
            addSeries({ title: vitamins, rule: { every: "day", interval: 1, weekdays: null }, words: "every day", occurs: () => true, firstDue: today,
              tick: (due, day, r) => due <= day && r() < 0.85 });
            const bins = (d: Day) => [1, 4].includes(weekdayOf(d));
            addSeries({ title: "Put the bins out", rule: { every: "week", interval: 1, weekdays: ["mon", "thu"] }, words: "every week on Mon and Thu", occurs: bins,
              firstDue: firstOnOrAfter(today, bins), tick: (due, day, r) => due <= day && r() < 0.9 });
            addSeries({ title: "Pay the rent", rule: { every: "month", interval: 1, weekdays: null }, words: "every month on the 31st", occurs: monthlyOn(31),
              firstDue: last31stBefore(today), tick: (due, day, r) => (due <= day && r() < 0.7) || (due === plusDays(day, 1) && r() < 0.15) });
            addSeries({ title: "Renew the domain", rule: { every: "year", interval: 1, weekdays: null }, words: "every year on Feb 29", occurs: yearlyOn(2, 29),
              firstDue: "2024-02-29", tick: (due, day, r) => due <= day && r() < 0.9 });
            const car = plusDays(today, 120);
            addSeries(
              { title: "Renew the car registration", rule: { every: "year", interval: 1, weekdays: null }, words: `every year on ${car.slice(5)}, deferred until two weeks before`,
                occurs: yearlyOn(partsOf(car)[1], partsOf(car)[2]), firstDue: car, tick: (due, day, r) => due <= day && r() < 0.9 },
              14,
            );
          }
          check(index);
          if (!away) morning();
        } else if (step.what === "noon") {
          if (!away) noon(index);
        } else if (!away) {
          evening();
        }
      }
      endOfDay();
      if (options.log && (partsOf(today)[2] === 1 || today === lastDay)) {
        options.log(`${today}: ${n.tasksMade} tasks made, ${count("SELECT count(*) AS n FROM tasks WHERE status IN ('open', 'in_progress')")} open, ${n.handoffSessions} hand-off sessions, ${Math.round(performance.now() - began)} ms`);
      }
    }
    n.trailLines = count("SELECT count(*) AS n FROM trail");
  } finally {
    copies.stop();
    look.close();
    store.close();
  }
  const size = (path: string) => (existsSync(path) ? statSync(path).size : 0);
  n.fileBytes = size(file) + size(`${file}-wal`);
  n.copiesBytes = existsSync(copiesAt) ? readdirSync(copiesAt).reduce((sum, name) => sum + size(join(copiesAt, name)), 0) : 0;
  n.ms = Math.round(performance.now() - began);
  return { repeats: series.map(({ title, words, dues }) => ({ title, words, dues })), broken, brokenCount, numbers: n };
}

/** The numbers in a few plain lines, for the run's output. */
export function said(r: Rehearsal): string {
  const x = r.numbers;
  const mb = (b: number) => `${(b / 1_048_576).toFixed(1)} MB`;
  return [
    `${x.days} days, clock changes on ${x.clockChanges.join(" and ") || "none"}, in ${(x.ms / 1000).toFixed(1)} s.`,
    `${x.tasksMade} tasks made (${x.nextOnesMade} next ones of repeating tasks, ${x.byAgents} by agents), ${x.finished} finished, ${x.dropped} dropped, ${x.restored} brought back, ${x.deferred} deferred.`,
    `${x.repeatsTicked} repeats ticked off. ${x.approved} approved and ${x.dismissed} dismissed. ${x.looked} looked at in Review.`,
    `${x.handedOff} handed off, ${x.handoffSessions} hand-off sessions started, ${x.windowStarts} started from the window, ${x.triedAgain} sessions that stopped unfinished.`,
    `Most hand-offs started in a day: ${x.mostHandoffsInADay} (cap ${HANDOFFS_PER_DAY}, reached on ${x.daysAtCap} days). Longest wait past its time: ${Math.round(x.longestWaitHours)} hours.`,
    `Most copies kept: ${x.mostCopies}. Most in "Finished by agents": ${x.mostInReview}; it emptied by itself on ${x.reviewEmptiedOn ?? "no day"}.`,
    `Most open tasks: ${x.mostOpen}. Longest Past due and Today on Mine: ${x.longestMorning}.`,
    `The file: ${mb(x.fileBytes)}, ${x.trailLines} trail lines. The copies: ${mb(x.copiesBytes)} in all.`,
    `Slowest view: ${x.slowestViewMs.toFixed(1)} ms. Slowest hand-off run: ${x.slowestTickMs.toFixed(1)} ms.`,
  ].join("\n");
}

/**
 * The rehearsal's tests, for a test file to run: the stretch is rehearsed
 * once, on a throwaway data folder removed at once, then each test says
 * which of the morning checks held. `clockChanges` are the days the clocks
 * change in the stretch, so a run that misses one fails.
 */
export function rehearsalTests(options: RehearsalOptions, clockChanges: Day[]): void {
  let run: Rehearsal;
  const held = (kind: Kind) => assert.deepEqual(run.broken[kind], [], `${run.brokenCount[kind]} broke, the first of them listed`);
  const span = `${options.days} days from ${options.from}`;

  before(async () => {
    const folder = mkdtempSync(join(tmpdir(), SCRATCH_PREFIX));
    try {
      run = await rehearse(folder, options);
    } finally {
      removeQuietly(folder);
    }
  });

  test(`${span}, across the clock changes, rehearsed: tasks added, deferred, finished, dropped, repeats ticked, hand-offs, a stretch away`, (t) => {
    t.diagnostic(said(run));
    const x = run.numbers;
    assert.deepEqual(x.clockChanges, clockChanges);
    assert.ok(x.tasksMade > 200 && x.finished > 100 && x.dropped > 0 && x.deferred > 0 && x.restored > 0, "a stretch of real use");
    assert.ok(x.handoffSessions > 50 && x.daysAtCap > 0 && x.triedAgain > 0 && x.approved > 0 && x.dismissed > 0, "hand-offs, to the cap and tried again, and tasks waiting for the person's OK");
    assert.equal(x.mostCopies, Math.min(14, x.days));
  });

  test(`${span}: every morning each open task is in its group, Past due, Today, Tomorrow, Upcoming or No date`, () => held("groups"));

  test(`${span}: every morning the list opens short, on Mine: only the person's own tasks, none deferred or waiting for their OK`, () => held("short"));

  test(`${span}: every repeat's next one is on its day: every day, Mon and Thu, the 31st, Feb 29, and a yearly one deferred until two weeks before`, () => {
    held("repeats");
    const dues = (title: string) => run.repeats.find((r) => r.title === title)!.dues;
    // The 31st is the last day of a shorter month, and the 31st again the month after.
    assert.deepEqual(dues("Pay the rent").slice(0, 3), ["2027-01-31", "2027-02-28", "2027-03-31"]);
    // Feb 29 is Feb 28 in a short year, and Feb 29 again in a leap year.
    assert.deepEqual(dues("Renew the domain"), ["2024-02-29", "2027-02-28", "2028-02-29"]);
    assert.ok(dues("Take the vitamins").length > options.days / 2);
  });

  test(`${span}: never more than 14 copies, the newest ones, one a day, nothing half made`, () => held("copies"));

  test(`${span}: never more hand-offs started in a day than the cap, and a due one waits only for the cap`, () => {
    held("handoffs");
    assert.equal(run.numbers.mostHandoffsInADay, HANDOFFS_PER_DAY);
  });

  test(`${span}: "Finished by agents" holds what agents finished in the last 14 days that the person hasn't looked at, and empties by itself while they are away`, () => {
    held("review");
    const away = options.away!;
    const emptied = run.numbers.reviewEmptiedOn;
    assert.ok(emptied !== null, "it emptied while the person was away");
    assert.ok(daysBetween(plusDays(options.from, away.from), emptied) <= 15, `it emptied on ${emptied}, two weeks after the person left at most`);
  });

  test(`${span}: no task is lost, and the trail only grows`, () => held("kept"));
}
