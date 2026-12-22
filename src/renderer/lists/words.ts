// The words the lists use: group names, days, times, who, and status. Plain
// functions with no page, so the tests run them without the window. Their
// style follows Corillo's (by the same author, MIT): "Today", "Yesterday, 7:55 PM",
// "Monday, 7:55 PM", "Nov 8, 7:55 PM", in the Mac's own language and region.
//
// The name you see comes from src/name.ts, never written here.
import { APP_NAME } from "../../name.ts";
import { addDays, GROUP_NAMES, today as macDay } from "../../store/groups.ts";
import type { By, Day, Moment, Status } from "../../store/types.ts";
import type { DoneDayKey, GroupKey, Whose } from "../../window/contract.ts";

/** Each group's heading, but Done's, which are days (groupHeading). */
export const GROUP_HEADINGS: Readonly<Record<Exclude<GroupKey, DoneDayKey>, string>> = {
  ...GROUP_NAMES,
  waiting: "Waiting for your OK",
  finished: "Finished by agents",
  // Where the results come from (Batch 25, F-17): every task, whatever tab
  // the search started from, which stays in front (Batch 10, F-35).
  found: "Found in all tasks",
};

/** The day one of Done's groups is for (Batch 12, item 5), or null for any other group. */
export const doneDay = (key: GroupKey): Day | null => (key.startsWith("done:") ? key.slice("done:".length) : null);

/** A group's heading. Done's say their day as the lists do: "Today", "Yesterday", "Nov 8". */
export function groupHeading(key: GroupKey, today: Day, locale?: string): string {
  const day = doneDay(key);
  return day === null ? GROUP_HEADINGS[key as Exclude<GroupKey, DoneDayKey>] : dayWords(day, today, locale);
}

/** The switch at the top of Tasks. */
export const WHOSE_NAMES: Readonly<Record<Whose, string>> = { mine: "Mine", agents: "Agents", all: "All" };

const STATUS_NAMES: Readonly<Record<Status, string>> = { open: "Open", in_progress: "In progress", done: "Done", dropped: "Dropped" };

export const statusName = (status: Status) => STATUS_NAMES[status];

/** An agent's name as a person reads it: "writer" is "Writer", "financial-advisor" is "Financial advisor", "claude" is "Claude". */
export function agentName(name: string): string {
  const words = name.replace(/[-_]+/g, " ").trim();
  return words === "" ? "An agent" : words[0]!.toUpperCase() + words.slice(1);
}

/**
 * A session the person didn't start from Brega that carries the mark of one
 * nobody watches (a relay's, say): Brega has no record of it, only the mark,
 * which the decisions it asks, reads, confirms or closes keep (B36-S5).
 */
export const RUN_NOBODY_WATCHED = "A run nobody watched";

/**
 * Who did something, in a word or two: on a trail line, or beside a finished
 * task. A session Brega didn't start is "Your session" (Batch 26, B-19): all
 * the page knows of it is that kind, never which agent ran in it.
 */
export function byName(by: By): string {
  switch (by.kind) {
    case "you":
      return "You";
    case "own session":
      return by.attended === false ? RUN_NOBODY_WATCHED : "Your session";
    case "started session":
      return by.agent ? agentName(by.agent) : "An agent";
    case "app":
      return APP_NAME;
  }
}

/** What "Your session" means, on its tooltip and to VoiceOver: there is no agent's name to give. */
export const OWN_SESSION_WORDS = `An agent in a session you opened. ${APP_NAME} doesn't know which agent.`;

/** Who did something and how, after "by": "you, in the window", "Writer, with nobody watching". */
export function byWords(by: By): string {
  switch (by.kind) {
    case "you":
      return by.via === "command line" ? "you, at the command line" : by.via === "connector" ? "you, through a session" : "you, in the window";
    case "own session":
      return by.attended === false ? "an agent, in a session started with nobody watching" : "an agent, in a session you opened yourself";
    case "started session": {
      const name = byName(by);
      return by.attended === false ? `${name}, with nobody watching` : `${name}, started from ${APP_NAME}`;
    }
    case "app":
      return APP_NAME;
  }
}

/** The colours agents are drawn in, the same façade pastels Corillo uses. */
export const AGENT_COLOURS = ["peach", "sky", "mint", "lilac", "ochre", "rose"] as const;
export type AgentColour = (typeof AGENT_COLOURS)[number];

/** The colour an agent's name always gets, so an agent looks the same on every row (as in Corillo). */
export function agentColour(name: string): AgentColour {
  let hash = 0;
  for (const ch of name.toLowerCase()) hash = (hash * 31 + ch.charCodeAt(0)) >>> 0;
  return AGENT_COLOURS[hash % AGENT_COLOURS.length]!;
}

// Days and times ---------------------------------------------------------------

const FORMATS = {
  time: { hour: "numeric", minute: "2-digit" },
  day: { day: "numeric", month: "short" },
  dayAndYear: { day: "numeric", month: "short", year: "numeric" },
  weekday: { weekday: "long" },
  full: { dateStyle: "long", timeStyle: "short" },
} satisfies Record<string, Intl.DateTimeFormatOptions>;
const made = new Map<string, Intl.DateTimeFormat>();

function written(d: Date, kind: keyof typeof FORMATS, locale?: string): string {
  const key = `${kind} ${locale ?? ""}`;
  let format = made.get(key);
  if (!format) made.set(key, (format = new Intl.DateTimeFormat(locale, FORMATS[kind])));
  return format.format(d);
}

/** A day as a Date at its start, in the Mac's time zone. */
function dateOf(day: Day): Date {
  const [y, m, d] = day.split("-").map(Number) as [number, number, number];
  return new Date(y, m - 1, d);
}

/** The Mac's own day that a date falls on: the store's one way of saying it. */
const localDay = (d: Date): Day => macDay(d);

/** The Mac's own day that a moment falls on. */
export const dayOfMoment = (moment: Moment): Day => localDay(new Date(moment));

/**
 * A day, as the lists say it: "Today", "Tomorrow", "Yesterday", the weekday
 * for the rest of this week ahead ("Friday"), then the date ("Nov 20"), with
 * the year when it isn't this one.
 */
export function dayWords(day: Day, today: Day, locale?: string): string {
  if (day === today) return "Today";
  if (day === addDays(today, 1)) return "Tomorrow";
  if (day === addDays(today, -1)) return "Yesterday";
  const date = dateOf(day);
  if (day > today && day <= addDays(today, 6)) return written(date, "weekday", locale);
  return written(date, date.getFullYear() === dateOf(today).getFullYear() ? "day" : "dayAndYear", locale);
}

/** A day in the middle of a sentence: "today", "tomorrow", "Friday", "Nov 20". */
const inSentence = (words: string) => words.replace(/^(Today|Tomorrow|Yesterday)$/, (w) => w.toLowerCase());

/** When a deferred task comes back into the list: "Comes back tomorrow", "Comes back Friday". */
export const backWords = (day: Day, today: Day, locale?: string) => `Comes back ${inSentence(dayWords(day, today, locale))}`;

/** A deferred row's due day, beside when it comes back, so the two days can't be mixed up (Batch 25, F-24): "Due Dec 1", "Due tomorrow". */
export const dueWords = (day: Day, today: Day, locale?: string) => `Due ${inSentence(dayWords(day, today, locale))}`;

/**
 * By Who in the open task, for a task an agent has with no hand-off:
 * setting Who starts nothing (Batch 7, R-1).
 */
export const noHandoffWords = (who: string) => `${agentName(who)} won't start on this by itself. Press Start, or ask an agent to hand it off.`;

/**
 * By Who in the open task, for a task kept for an agent this Mac doesn't
 * have (any typed name was taken before Batch 7): nothing can start it, so
 * the line says how to put it right (review B7-3).
 */
export const missingAgentWords = (who: string) => `${agentName(who)} isn't an agent on this Mac. Choose another under Who.`;

/** The full date and time, for a tooltip: "November 9, 2026 at 7:55 PM". */
export function fullTime(moment: Moment, locale?: string): string {
  const then = new Date(moment);
  return Number.isNaN(then.getTime()) ? "" : written(then, "full", locale);
}

// Lines on the window ----------------------------------------------------------

/** Under an open group's first tasks: "5 more". */
export const moreWords = (n: number) => `${n} more`;

/**
 * Under every task the window holds of a group bigger than that (Batch 27,
 * Part A): how many more it has. Plain words, not a button: there is
 * nothing more to open.
 */
export const notHeldWords = (n: number) => `${n} more not shown here. Search finds them.`;

/** When in its day a task was done, on a row under its day in Done (Batch 12, item 5): "9:14 AM". */
export function timeWords(moment: Moment, locale?: string): string {
  const then = new Date(moment);
  return Number.isNaN(then.getTime()) ? "" : written(then, "time", locale);
}

/** The mark on a row an agent handed back (Batch 12, item 7): its tooltip and its name for VoiceOver. */
export const handedBackWords = (by: By) => `Handed back by ${finishedBy(by)}`;
/** What the mark says on the row, after its dot. */
export const HANDED_BACK = "Handed back";

// What VoiceOver is given (Batch 11, G-6) -------------------------------------------
// A count is read with a word, a row by its task, and a control on a row
// says which task it is for. The words a person sees stay as they are.

/** A count of tasks, read: "1 task", "12 tasks". */
export const taskCount = (n: number) => `${n} ${n === 1 ? "task" : "tasks"}`;

/**
 * The Review tab's count, read: "Review, 3 to look at". It counts what waits
 * for the person's OK and what agents finished, so not "waiting", which in Brega means
 * waiting for the person's OK (review, R-2).
 */
export const reviewTabName = (n: number) => (n > 0 ? `Review, ${n} to look at` : "Review");

/** A group's heading, read with its count: "Past due, 2 tasks". */
export const groupName = (heading: string, n: number) => `${heading}, ${taskCount(n)}`;

/** A count of reminders waiting for the person's OK, read (Batch 34): "1 reminder". */
export const reminderCount = (n: number) => `${n} ${n === 1 ? "reminder" : "reminders"}`;

/** Review's "Waiting for your OK" with reminders in it, read: "Waiting for your OK, 1 task and 2 reminders". */
export const waitingGroupName = (heading: string, tasks: number, reminders: number) =>
  reminders === 0 ? groupName(heading, tasks) : tasks === 0 ? `${heading}, ${reminderCount(reminders)}` : `${heading}, ${taskCount(tasks)} and ${reminderCount(reminders)}`;

/** A control on a task's row, read with the task it is for: "Looks good, Pay the rent". */
export const forTask = (label: string, title: string) => `${label}, ${title.trim().replace(/\s+/g, " ")}`;

/** What a row is read as, on its own: what it shows, in a sentence's words. */
export interface RowFacts {
  title: string;
  status: Status;
  /** The agent who has it (who), or whose session works on it now. */
  agent: string | null;
  /** Who handed it back to the person, while that is still the news (Batch 12, item 7). */
  handedBack: By | null;
  working: boolean;
  /** For a task waiting for the person's OK: who made it. */
  madeBy: By | null;
  finishedBy: By | null;
  finishedAt: Moment | null;
  /** "Comes back Thursday", for a deferred row. */
  back: Day | null;
  /** "every week on Monday", for a repeating one. */
  repeats: string | null;
  /** The due day, where the row shows it. */
  due: Day | null;
}

/**
 * A row as VoiceOver reads it: its title, then what the row shows beside
 * it, in order: "Draft the blog intro, Writer, working now", "Renew the car
 * registration, due Nov 11", "Pay the bill, done by you, yesterday",
 * "Choose the opening line, handed back by Writer, due today".
 */
export function rowName(row: RowFacts, today: Day): string {
  const lower = (words: string) => words[0]!.toLowerCase() + words.slice(1);
  const parts = [row.title.trim().replace(/\s+/g, " ")];
  if (row.status === "done" || row.status === "dropped") {
    const how = row.status === "done" ? "done" : "dropped";
    parts.push(row.finishedBy ? `${how} by ${finishedBy(row.finishedBy)}` : how);
    if (row.finishedAt) parts.push(inSentence(dayWords(dayOfMoment(row.finishedAt), today)));
    return parts.join(", ");
  }
  if (row.madeBy) parts.push(`made by ${finishedBy(row.madeBy)}`);
  if (row.handedBack) parts.push(`handed back by ${finishedBy(row.handedBack)}`);
  if (row.status === "in_progress" && !row.working) parts.push("in progress");
  if (row.agent !== null) parts.push(agentName(row.agent));
  if (row.working) parts.push("working now");
  if (row.back !== null) parts.push(lower(backWords(row.back, today)));
  if (row.repeats !== null) parts.push(`repeats ${row.repeats}`);
  if (row.due !== null) parts.push(`due ${inSentence(dayWords(row.due, today))}`);
  return parts.join(", ");
}

/** Under a group "N more" opened: back to its first seven (Batch 10, F-32). */
export const FEWER = "Show fewer";

/** A dropped task's mark, where a done one has its tick: what a click on it does (Batch 10, F-25). */
export const BRING_BACK = "Bring back";

/** A row's tick box, as VoiceOver names it with its task (Batch 11, G-6): ticked, the task is done. */
export const MARK_DONE = "Mark done";

/** Who finished a task, after "by": "you", "Writer", "your session" (Batch 10, F-40; Batch 26, B-19). */
export function finishedBy(by: By): string {
  switch (by.kind) {
    case "you":
      return "you";
    case "own session":
      return "your session";
    default:
      return byName(by);
  }
}

/**
 * What the Tasks tab says on the window's first run, with no tasks at all
 * (Batch 10, F-22): where to type one, and the keys that open that box from
 * any app ("Control-Option-Space"). Not "above": in a wide window the box is
 * over the pane, not over these words (review R-11).
 */
export const firstRunWords = (keys: string) => `No tasks yet. Type one in Add a task, or press ${keys} from any app.`;

/** What an empty Tasks tab says, for each position of the switch. */
export const EMPTY_TASKS: Readonly<Record<Whose, string>> = {
  mine: "Nothing waits on you.",
  agents: "Your agents have nothing.",
  all: "No tasks.",
};

export const EMPTY_REVIEW = "Nothing to review.";
/** Under it (Batch 25, F-15): what will ever arrive in Review. */
export const REVIEW_HOLDS = "Tasks your agents finish or drop show here, and so do tasks that wait for your OK.";
export const EMPTY_DONE = "Nothing done yet.";
export const EMPTY_FOUND = "No tasks have those words.";
/** When there were more tasks than the window was given. */
export const MORE_THAN_SHOWN = "There are more than the window can show. Search finds the rest.";
