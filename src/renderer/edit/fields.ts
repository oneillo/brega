// The parts of the open task you can change (#detail-fields), top to bottom
// (Batch 9: the task's settings at the top, then the notes): its title;
// under it, the facts' line the lists draw (its ID first; 2026-11-22);
// on a task an agent finished or dropped, what it did,
// whole (Batch 10, F-10; src/renderer/trail/finished.ts); a button for each
// file or page the task is about (F-9); the settings in one
// compact block, in one order at every width (Defer until, Due, Repeat, Who,
// Suggested agent; Batch 25, F-5), each box about as wide as what goes in it; then the
// notes, the widest part. The actions on the task (Mark done, Drop, Bring
// back) are in the row above the title, and where it stands under that row
// (src/renderer/start/). An agent under Who that nothing will start says so
// by Who (F-12). Each task opens at its top, wherever the last one was
// scrolled (F-8). A task waiting for your OK has its box, with
// Approve, right under the title and notes (src/renderer/waiting/): under
// the whole task, with the settings after it. Each part is saved on its own
// when the person leaves it or presses Return, and the title, notes or day being
// typed are saved too when the window closes or the app quits (make-better M-1, B8R-2). Nothing but the title is
// required: every other part can be emptied. Escape leaves the title, the
// notes or a day box keeping what they typed, as leaving them any other way
// does, and Command-Z takes it back (Batch 10, F-1; for the days, Batch 12):
// a day it can't read stays in its box, marked. Escape in any of them gives
// the keys back to the task's row (src/renderer/keys/, Batch 11, G-4), and
// so does Return in Defer until when they came there with D, as T and W leave
// them. When another program keeps the tasks file busy
// for too long, what they typed stays in its box, and leaving the box again (or
// the window closing) saves it (Batch 10 review, R-2).
//
// The person and an agent at once (Batch 12, item 8): while they type in the title,
// the notes, Due or Defer until, an agent's change to the task lands in
// every part but the one they are in, and what they typed is saved as they leave
// it. If the agent changed that same part meanwhile, theirs is kept and a
// notice says so, naming the agent when only one changed the task (review
// B12-R4 and R5): Command-Z brings back the agent's, which is on the trail
// too. A box the person typed nothing in is never saved, not even as the window
// closes; one they typed in is saved then, with no notice.
//
// The shell redraws whenever the store changes, which can be every second
// while an agent works. The parts are made once per task and then only
// brought up to date, and never one that has the keys or is being saved: a
// field being typed in keeps what the person typed.
//
// Links (Batch 9, item 8; src/renderer/links/): notes with links show them,
// read, until the person clicks the notes to type in their box; and the links alone
// on their line get a button under the title, above the settings (F-9).
import { weekdayOf } from "../../days.ts";
import { DAY_NAMES, repeatWords } from "../../store/groups.ts";
import { MAX_REPEAT_INTERVAL, WEEKDAYS, type RepeatEvery, type RepeatRule, type Task, type TaskChanges, type TaskId, type TrailEntry, type Weekday } from "../../store/types.ts";
import type { ChangeResult, Detail } from "../../window/contract.ts";
import { landOn } from "../keys/land.ts";
import { keysToRow } from "../lists/index.ts";
import { agentName, missingAgentWords, noHandoffWords } from "../lists/words.ts";
import { linkedNotes, openButtons } from "../links/index.ts";
import { cross } from "../shell/marks.ts";
import type { Shell } from "../shell/shell.ts";
import { firstAction } from "../start/index.ts";
import { startable, stateOf } from "../start/state.ts";
import { finishedBy } from "../trail/finished.ts";
import { SETTLE_MS, waitingBox } from "../waiting/index.ts";
import { dayFromWords, dayLabel, nextWeek } from "./days.ts";
import { make } from "./dom.ts";
import type { Edits } from "./edits.ts";
import { changedWords, named } from "./notices.ts";

export interface Fields {
  /** After every redraw. */
  render(): void;
  /** Put the keys in Defer until, to type a day (the D key). */
  focusDefer(): void;
}

interface Built {
  id: TaskId;
  root: HTMLElement;
  /** The keys in Defer until, by the D key. */
  focusDefer(): void;
  /** Where a waiting task's box goes: between the notes and the other parts. */
  waiting: HTMLElement;
  update(task: Task): void;
  /** Save the title, notes or day being typed, as leaving the box would. */
  keep(): void;
  /** Another task is opened, or none: a day typed that it can't read is said, and waits (S-14). */
  leave(): void;
}

const DAY_HINT = "Type a day";
/** "every week" as a fact on its own: "Every week". */
const capital = (words: string) => words.charAt(0).toUpperCase() + words.slice(1);
/** Over the notes of a task an agent handed back with a question: how to answer it (Batch 25, F-3). */
export const ANSWER_HOW = "Write your answer here, then Start again.";
/** Beside a day box's name, when it can't read the day typed: short, so it fits there (Batch 26, S-14). The box's tooltip has more ways to write one. */
const NOT_A_DAY = "Not a day. Try fri.";
/** A session Brega didn't start, as the window names it (byName, src/renderer/lists/words.ts). */
const YOUR_SESSION = "Your session";
/** A part of a task the person types in, which an agent can change while they do. */
type TypedPart = "title" | "notes" | "due" | "deferUntil";
const PART_WORDS: Record<TypedPart, string> = { title: "title", notes: "notes", due: "due day", deferUntil: "defer day" };

/** A day box left with words it can't read. */
export interface DayLeft {
  part: "due" | "deferUntil";
  typed: string;
}

/**
 * The task was left with a day its box can't read (Batch 26, S-14): `The due
 * day of "Renew passports" isn't changed: "someday soon" isn't a day. What
 * you typed waits in its box.` Both boxes, in one notice (review, R-4): `The
 * defer and due days of ... aren't changed: "x" and "y" aren't days. What
 * you typed waits in their boxes.`
 */
export function notChangedWords(title: string, left: readonly [DayLeft, ...DayLeft[]]): string {
  const [first, second] = left;
  if (second === undefined) return `The ${PART_WORDS[first.part]} of ${named(title)} isn't changed: ${named(first.typed)} isn't a day. What you typed waits in its box.`;
  const typed = first.typed === second.typed ? `${named(first.typed)} isn't a day` : `${named(first.typed)} and ${named(second.typed)} aren't days`;
  return `The defer and due days of ${named(title)} aren't changed: ${typed}. What you typed waits in their boxes.`;
}

/**
 * What the person typed in a day box that it can't read, kept in the page's
 * memory when they leave the task, by task and box, with the day the task
 * held then (Batch 26, S-14). Opened again, the box holds it, marked, until
 * it is fixed or emptied, or the task gets another day some other way. Never
 * saved, and gone when the window closes.
 */
const waitingDays = new Map<string, { typed: string; over: string | null }>();

/**
 * The person typed over a change someone else made to the same part (Batch 12, item
 * 8; Due and Defer until, review B12-R4): `Writer changed the notes of
 * "Renew the lease" while you typed. Yours are kept; Command-Z brings back
 * Writer's.` Without a name when the trail doesn't give one.
 */
export function typedOverWords(who: string | null, part: TypedPart, title: string): string {
  const words = PART_WORDS[part];
  const yours = part === "notes" ? "Yours are kept" : "Yours is kept";
  if (who === null) return `The ${words} of ${named(title)} changed while you typed. ${yours}; Command-Z brings back the other ${words}.`;
  const theirs = who === "An agent" ? "the agent's" : who === YOUR_SESSION ? "your session's" : `${who}'s`;
  return `${who} changed the ${words} of ${named(title)} while you typed. ${yours}; Command-Z brings back ${theirs}.`;
}

/**
 * Who the typed-over notice names, from the trail's changes since the person began
 * (the lines after `seen`), their own in the window left out: the one writer
 * there, by name (`label` names a session's agent), or "Your session" for
 * one Brega didn't start, as the window names it everywhere (byName in
 * src/renderer/lists/words.ts; Batch 26, B-19). Two or more agents:
 * "An agent", since the trail's lines don't say which changed this part
 * (review B12-R5). Null when one of them isn't an agent (the person at the command
 * line, or the app) or there are none.
 */
export function typedOverWho(trail: readonly TrailEntry[], seen: number, label: (agent: string) => string): string | null {
  const names = new Set(
    trail
      .filter((l) => l.id > seen && l.kind === "changed" && !(l.by.kind === "you" && l.by.via === "window"))
      .map((l) => (l.by.kind === "started session" && l.by.agent ? label(l.by.agent) : l.by.kind === "own session" ? YOUR_SESSION : null)),
  );
  if (names.size === 1) return [...names][0]!;
  return names.size > 1 && !names.has(null) ? "An agent" : null;
}

/**
 * The line by Who, or null: an agent there this Mac lacks, or one that
 * nothing will start (no hand-off, no session). An agent this Mac lacks is
 * said once: by greyed Start, at the top, when Start shows (Batch 13, L-4);
 * here only when it doesn't (a task waiting for the person's OK).
 */
function whoWords(d: Detail): string | null {
  const { task } = d;
  if (task.who === null || task.status !== "open" || d.running !== null) return null;
  if (!d.agents.some((a) => a.name.toLowerCase() === task.who!.toLowerCase())) return startable(d) ? null : missingAgentWords(task.who);
  if (task.handoffAt !== null || task.waitingForOk) return null;
  return noHandoffWords(task.who);
}

export function createFields(shell: Shell, edits: Edits): Fields {
  let built: Built | null = null;

  const build = (id: TaskId, first: Task): Built => {
    let task = first;
    /** Parts being saved: not brought up to date until the store answers. */
    const saving = new Set<HTMLElement>();
    /** Parts typed in that the tasks file stayed too busy to save: kept as typed, and saved again when the person leaves them (R-2). */
    const unsaved = new Set<HTMLElement>();
    /** Whether a part may be brought up to date: it doesn't have the keys, isn't being saved, and holds nothing unsaved. */
    const idle = (part: HTMLElement) => !saving.has(part) && !unsaved.has(part) && !part.contains(document.activeElement);

    /** An agent as the window names it. */
    const label = (name: string) => shell.state.detail?.agents.find((a) => a.name.toLowerCase() === name.toLowerCase())?.label ?? agentName(name);
    /** `again`: what lets a typed part be saved again, if the tasks file stays too busy to save it now. Gives the store's answer. */
    const save = async (part: HTMLElement, changes: TaskChanges, again?: () => void): Promise<ChangeResult | null> => {
      saving.add(part);
      try {
        const result = await edits.run(`the change to ${named(task.title)}`, [{ op: "update", id, changes }]);
        if (again && result?.ok === false && result.code === "busy") {
          unsaved.add(part);
          again();
        } else unsaved.delete(part);
        // A defer or Who can take it out of the list: the notice says where it went (Batch 10, F-4, F-12, F-38).
        const said = result?.ok && result.before ? changedWords(result.before, result.task, edits.today(), label) : null;
        if (said !== null) shell.say(said);
        return result;
      } finally {
        saving.delete(part);
        if (built?.id === id && shell.state.detail?.task.id === id) built.update(shell.state.detail.task);
      }
    };

    /** Escape lets go of the keys: what the person typed is saved as they leave, as any other way of leaving saves it (F-1; the days, Batch 12). */
    const escapes = (field: HTMLInputElement | HTMLTextAreaElement) =>
      (field as HTMLElement).addEventListener("keydown", (event) => {
        if (event.key !== "Escape" || event.isComposing) return;
        event.preventDefault();
        field.blur();
      });

    /** Left again after the file stayed busy: saved as it is, changed or not (R-2). */
    const leftAgain = (field: HTMLElement, saveIt: () => void) =>
      field.addEventListener("blur", () => {
        if (unsaved.has(field) && !saving.has(field)) saveIt();
      });

    /**
     * The title, notes or a day as they were when the person began typing, and the
     * trail's last line then: if someone else changed that part before their
     * typing was saved, the notice says so (Batch 12, item 8; the days,
     * review B12-R4). A box the person typed nothing in is never saved, so closing
     * the window with the keys in it leaves an agent's change to it as it
     * is. A box they typed in is saved as the window closes, over the agent's,
     * without a notice: the window is gone, and the agent's is on the trail.
     */
    const typedOver = (part: TypedPart) => {
      let begun = false;
      let base: string | null = null;
      let seen = 0;
      const lastLine = () => (shell.state.detail?.task.id === id ? (shell.state.detail.trail.at(-1)?.id ?? 0) : 0);
      return {
        begin() {
          begun = true;
          base = task[part];
          seen = lastLine();
        },
        /** Whether the box holds something other than what it held when the person began. */
        typed: (value: string) => !begun || value !== base,
        /** After a save of what the person typed: said if the part had changed under them; what was saved is the new start. */
        saved(result: ChangeResult | null) {
          if (!result?.ok || !result.before) return;
          const was = base;
          base = result.task[part];
          if (!begun || result.before[part] === was || result.task[part] === result.before[part]) return;
          const who = typedOverWho(shell.state.detail?.task.id === id ? shell.state.detail.trail : [], seen, label);
          shell.say(typedOverWords(who, part, result.task.title));
          seen = lastLine();
        },
      };
    };

    /** A line beside a setting's name, on its line: shown, it moves nothing in the details (Batch 26, S-14; before, under its controls). */
    const byName = (part: HTMLElement, line: HTMLElement) => {
      const name = part.querySelector(".edit-label")!;
      const head = make("div", "edit-head");
      name.replaceWith(head);
      head.append(name, line);
      return part;
    };

    /**
     * A setting: its name over its controls. On a done or dropped task, its
     * name over what it holds, as a plain fact in their place, and nothing
     * when it holds nothing (Batch 26, S-18): `asFact` says which.
     */
    const facts: { part: HTMLElement; asFact: (words: string | null) => void }[] = [];
    const setting = (key: string, label: string, ...controls: HTMLElement[]) => {
      const part = make("div", `edit-field edit-field-${key}`);
      const name = make("span", "edit-label", label);
      const value = make("div", "edit-value");
      value.append(...controls);
      // Said to VoiceOver with its name, "Due: Tue, Nov 17", and the name over it not said again.
      const fact = make("p", "edit-fact");
      const said = make("span", "edit-fact-name", `${label}: `);
      const words = document.createTextNode("");
      fact.append(said, words);
      fact.hidden = true;
      part.append(name, value, fact);
      facts.push({
        part,
        asFact(held) {
          const on = held !== null;
          value.hidden = on;
          fact.hidden = !on;
          if (on && words.data !== held) words.data = held;
          if (on) name.setAttribute("aria-hidden", "true");
          else name.removeAttribute("aria-hidden");
        },
      });
      return part;
    };

    // Title ---------------------------------------------------------------
    // A box that wraps, so a long title shows whole (security review, W-2:
    // Approve sits under it). Still one line to the store: Return saves it,
    // as in a one-line field, and never starts a new line.
    const title = make("textarea", "edit-title");
    title.rows = 1;
    title.setAttribute("aria-label", "Title");
    /** What Return saved while the person had the keys, so leaving the box doesn't save it twice. */
    let sent: string | null = null;
    const titleOver = typedOver("title");
    const saveTitle = () => {
      if (title.value.trim() === task.title || title.value === sent || !titleOver.typed(title.value)) return;
      sent = title.value;
      void save(title, { title: title.value }, () => (sent = null)).then(titleOver.saved);
    };
    title.addEventListener("focus", () => {
      sent = null;
      titleOver.begin();
    });
    title.addEventListener("change", saveTitle);
    title.addEventListener("keydown", (event) => {
      if (event.key !== "Enter" || event.isComposing) return;
      event.preventDefault();
      saveTitle();
    });
    escapes(title);
    leftAgain(title, saveTitle);

    // Notes ---------------------------------------------------------------
    const notes = make("textarea", "edit-notes");
    notes.setAttribute("aria-label", "Notes");
    notes.placeholder = "Add notes";
    /** What was last sent while the person had the keys, so a close right after leaving the box doesn't save it twice. */
    let notesSent: string | null = null;
    const notesOver = typedOver("notes");
    const saveNotes = () => {
      if (notes.value === task.notes || notes.value === notesSent || !notesOver.typed(notes.value)) return;
      notesSent = notes.value;
      void save(notes, { notes: notes.value }, () => (notesSent = null)).then(notesOver.saved);
    };
    notes.addEventListener("focus", () => {
      notesSent = null;
      notesOver.begin();
    });
    notes.addEventListener("change", saveNotes);
    escapes(notes);
    leftAgain(notes, saveNotes);

    // Defer until and Due: a day typed in words --------------------------
    const shown = (day: string | null) => (day === null ? "" : dayLabel(day, edits.today()));
    const dayPart = (part: "deferUntil" | "due", label: string) => {
      const field = make("input", "edit-day");
      field.type = "text";
      field.placeholder = DAY_HINT;
      field.setAttribute("aria-label", label);
      field.title = "Type a day: tomorrow, fri, next tue, in 3 days, nov 20, 12/1 or 2026-11-20. Empty it to clear it.";
      const clear = make("button", "edit-clear");
      clear.append(cross());
      clear.type = "button";
      clear.setAttribute("aria-label", `Clear ${label}`);
      clear.title = `Clear ${label}`;
      // The tooltip only repeats the name: VoiceOver reads it once (Batch 11, G-6).
      clear.setAttribute("aria-description", "");
      // A day it can't read stays in the box as the person typed it, with the warning
      // edge and one line beside the box's name, until they fix it or empty it (Batch
      // 10, F-15; beside the name since Batch 26, S-14); Escape leaves it there, as a click away does (Batch 12).
      // Nothing is saved: closing the window leaves the day as it
      // was (B8R-2), and leaving the task says so and keeps it waiting in its box (S-14).
      const bad = make("p", "edit-day-bad", NOT_A_DAY);
      bad.id = `edit-day-bad-${part}`;
      bad.hidden = true;
      // Said to VoiceOver as it appears, wherever the keys are by then (Batch 11, G-11).
      bad.setAttribute("role", "alert");
      let wrong = false;
      /** The day the task held when the box was marked: once it holds another (Tomorrow, T, W, an agent), the mark goes (R-5). */
      let markedOver: string | null = null;
      const mark = (on: boolean) => {
        wrong = on;
        markedOver = task[part];
        bad.hidden = !on;
        if (on) {
          field.setAttribute("aria-invalid", "true");
          field.setAttribute("aria-describedby", bad.id);
        } else {
          field.removeAttribute("aria-invalid");
          field.removeAttribute("aria-describedby");
        }
      };
      /** Save the day typed. One it can't read is marked, except as the window goes: then it is left as it was (B8R-2). */
      const saveDay = (closing: boolean) => {
        const text = field.value.trim();
        if (text === shown(task[part])) return void mark(false);
        const day = text === "" ? null : dayFromWords(text, edits.today(), edits.region());
        if (text !== "" && day === null) return void (closing || mark(true));
        mark(false);
        atFocus = field.value;
        void save(field, { [part]: day }, () => undefined).then(over.saved);
      };
      /** What the box held when the keys came to it, or when it was last saved: as the window goes, a box the person typed nothing in is left alone, so an agent's day stays (Batch 12, item 8). */
      let atFocus: string | null = null;
      /** An agent's change to this day while the person typed one: theirs is kept, and the notice says so (review B12-R4). */
      const over = typedOver(part);
      field.addEventListener("focus", () => {
        atFocus = field.value;
        over.begin();
      });
      field.addEventListener("change", () => saveDay(false));
      leftAgain(field, () => saveDay(false));
      escapes(field);
      clear.addEventListener("click", () => {
        field.value = "";
        mark(false);
        // The x goes with the day: the keys go to the box, now empty, in its place (G-4).
        landOn(field);
        // The empty day is the box's new start, so a day typed next isn't taken for an agent's change.
        void save(field, { [part]: null }).then(over.saved);
      });
      const wrap = make("span", "edit-day-box");
      wrap.append(field, clear);
      /** As the window goes: the day being typed, if this box still has the keys (a box left was saved as it was left), or one the file was too busy for. */
      const keep = () => {
        if ((document.activeElement === field && field.value !== atFocus) || unsaved.has(field)) saveDay(true);
      };
      /** Whether the box is marked over a day the task no longer holds. */
      const stale = () => wrong && task[part] !== markedOver;
      const waitingKey = `${id}:${part}`;
      // Left with a day it couldn't read, and the task still holds the day it held then: it waits here again, marked (S-14).
      const waited = waitingDays.get(waitingKey);
      if (waited !== undefined && waited.over === task[part]) {
        field.value = waited.typed;
        mark(true);
      }
      /** The task is being left: a day typed that it can't read waits for the task to be opened again, and is given back to be said (S-14). */
      const leave = (): DayLeft | null => {
        const text = field.value.trim();
        if (text === "" || text === shown(task[part]) || dayFromWords(text, edits.today(), edits.region()) !== null) {
          waitingDays.delete(waitingKey);
          return null;
        }
        waitingDays.set(waitingKey, { typed: field.value, over: task[part] });
        return { part, typed: text };
      };
      return { field, clear, wrap, bad, keep, mark, stale, leave, wrong: () => wrong };
    };
    const defer = dayPart("deferUntil", "Defer until");
    const due = dayPart("due", "Due");
    // Return in Defer until, when the keys came there by D, gives them back
    // to the list, on the open task's row, where T and W leave them: so
    // Command-Z undoes the defer at once (fresh reader, R-3). Came there by
    // Tab or a click, Return saves the day and the keys stay, as in Due
    // (Batch 11, G-5). Escape gives them back to the row either way, as
    // in every box of the details (G-4). If the task leaves the list, the
    // keys wait on the list with no row ringed, and Down or Up go on from
    // where it was (Batch 10, F-4). A day it can't read keeps them in the
    // field, to type it again.
    const backToList = () => keysToRow(shell, id);
    /** The keys came to Defer until by D (focusDefer), not by Tab or a click. */
    let byKey = false;
    defer.field.addEventListener("blur", () => (byKey = false));
    defer.field.addEventListener("keydown", (event) => {
      if (event.isComposing) return;
      if (event.key === "Escape") return backToList(); // After escapes() has left the box, saving the day typed.
      if (event.key !== "Enter") return;
      const text = defer.field.value.trim();
      if (text !== "" && dayFromWords(text, edits.today(), edits.region()) === null) return;
      // By Tab or a click: Return is the box's, as in Due, and saves the day there.
      if (!byKey) return;
      event.preventDefault();
      defer.field.blur(); // Saved as it leaves.
      backToList();
    });
    const later = (label: string, key: string, day: () => string) => {
      const b = make("button", "edit-defer-to", label);
      b.type = "button";
      b.title = `Defer until ${label.toLowerCase()} (key ${key})`;
      b.addEventListener("click", () => {
        // A day it couldn't read in the box goes: this one replaces it (R-5).
        defer.mark(false);
        void edits.deferTo(task, day());
      });
      return b;
    };
    const deferTomorrow = later("Tomorrow", "T", () => dayFromWords("tomorrow", edits.today())!);
    const deferWeek = later("Next week", "W", () => nextWeek(edits.today()));
    // Right beside the box, and together: in a narrow pane they go under it as a pair.
    const deferLater = make("span", "edit-defer-later");
    deferLater.append(deferTomorrow, deferWeek);

    // Repeat --------------------------------------------------------------
    const repeat = make("div", "edit-repeat");
    const every = make("span", "edit-repeat-word", "every");
    const count = make("input", "edit-repeat-count");
    count.type = "number";
    count.min = "1";
    count.max = "99";
    count.setAttribute("aria-label", "How many");
    const unit = make("select", "edit-repeat-unit");
    unit.setAttribute("aria-label", "Repeat");
    for (const value of ["", "day", "week", "month", "year"]) unit.append(new Option(value === "" ? "Never" : value, value));
    const weekdays = make("div", "edit-repeat-days");
    const dayButtons = WEEKDAYS.map((d) => {
      const b = make("button", "edit-repeat-day", DAY_NAMES[d]);
      b.type = "button";
      b.dataset.weekday = d;
      b.setAttribute("aria-pressed", "false");
      return b;
    });
    weekdays.append(...dayButtons);
    weekdays.title = "The days it comes back on. None: once a week.";
    repeat.append(every, count, unit, weekdays);
    /** Words and what shows, from the controls as they are now. */
    const layout = () => {
      const on = unit.value !== "";
      repeat.classList.toggle("on", on);
      every.hidden = !on;
      count.hidden = !on;
      weekdays.hidden = unit.value !== "week";
      const plural = Number(count.value) !== 1;
      for (const option of [...unit.options].slice(1)) option.textContent = plural ? `${option.value}s` : option.value;
    };
    /** The rule the controls say, as the person set them. */
    const rule = (): RepeatRule | null => {
      if (unit.value === "") return null;
      const days = dayButtons.filter((b) => b.getAttribute("aria-pressed") === "true").map((b) => b.dataset.weekday as Weekday);
      return { every: unit.value as RepeatEvery, interval: Number(count.value), weekdays: unit.value === "week" && days.length > 0 ? days : null };
    };
    /** Whether the number is one a repeat can have. */
    const countOk = () => {
      const n = Number(count.value);
      return Number.isInteger(n) && n >= 1 && n <= MAX_REPEAT_INTERVAL;
    };
    unit.addEventListener("change", () => {
      if (unit.value !== "" && !countOk()) count.value = "1";
      // Every week starts on one day, so it is plain which: the due day's
      // weekday, or today's with no due day (Batch 26, S-13). Unticked, it is
      // once a week, as before.
      if (unit.value === "week" && !dayButtons.some((b) => b.getAttribute("aria-pressed") === "true")) {
        const start = WEEKDAYS[(weekdayOf(task.due ?? edits.today()) + 6) % 7];
        dayButtons.find((b) => b.dataset.weekday === start)?.setAttribute("aria-pressed", "true");
      }
      layout();
      void save(repeat, { repeat: rule() });
    });
    count.addEventListener("change", () => {
      if (unit.value !== "" && !countOk()) {
        // Said here, in the window's own words, and put back as it was.
        shell.say(`Repeat needs a whole number from 1 to ${MAX_REPEAT_INTERVAL}.`);
        count.value = String(task.repeat?.interval ?? 1);
        layout();
        return;
      }
      layout();
      void save(repeat, { repeat: rule() });
    });
    for (const b of dayButtons) {
      b.addEventListener("click", () => {
        b.setAttribute("aria-pressed", String(b.getAttribute("aria-pressed") !== "true"));
        void save(repeat, { repeat: rule() });
      });
    }

    // Who and Suggested agent ---------------------------------------------
    // Each offers the agents on this Mac, the same list as Start's, plain
    // Claude included, named as the window names them everywhere, and nothing
    // typed (Batch 7, R-2). A name the task already holds in other capitals
    // is that agent. One this Mac has no agent for (set before Batch 7) is
    // offered too, as it is, so nothing is lost. While no agent is suggested,
    // Suggested agent shows the one Start offers from the task's words,
    // marked as a guess; nothing is kept until the person picks one (R-7). The guess
    // names an agent, so choosing it keeps that agent, never clears one: a
    // list the person is still in shows its lines as they were (review B7-1).
    const agentPart = (part: "who" | "suggestedAgent", label: string, nobody: string) => {
      const box = make("select", "edit-agent");
      box.setAttribute("aria-label", label);
      const fill = () => {
        const detail = shell.state.detail;
        const agents = detail?.agents ?? [];
        const held = task[part];
        const known = held === null ? null : (agents.find((a) => a.name.toLowerCase() === held.toLowerCase()) ?? null);
        const guess = part === "suggestedAgent" && held === null ? (detail?.guess ?? null) : null;
        const guessLabel = guess === null ? null : (agents.find((a) => a.name === guess)?.label ?? agentName(guess));
        const wanted: [string, string][] = [
          // Said short, so it shows whole in its box (F-29).
          ["", guessLabel === null ? nobody : `${guessLabel} (a guess)`],
          ...agents.map((a): [string, string] => [a.name, a.label]),
          ...(held !== null && known === null ? [[held, agentName(held)] as [string, string]] : []),
        ];
        const have = [...box.options].map((o) => [o.value, o.text]);
        if (JSON.stringify(wanted) !== JSON.stringify(have)) {
          const options = wanted.map(([value, text]) => new Option(text, value));
          if (guess !== null) options[0]!.dataset.guess = guess;
          box.replaceChildren(...options);
        }
        box.value = held === null ? "" : (known?.name ?? held);
      };
      box.addEventListener("change", () => {
        const value = box.value === "" ? (box.selectedOptions[0]?.dataset.guess ?? "") : box.value;
        void save(box, { [part]: value === "" ? null : value });
      });
      return {
        box,
        update() {
          if (idle(box)) fill();
        },
      };
    };
    const who = agentPart("who", "Who", "You");
    const suggested = agentPart("suggestedAgent", "Suggested agent", "None");

    // The pane --------------------------------------------------------------
    // The settings are two across, or one in a narrow pane, in the same order
    // (edit.css, F-5). The keys go through them row by row, as the person reads
    // them: the grid sets their order, not the page's.
    // By Who: an agent there that nothing will start, or that this Mac
    // doesn't have, says so right under it (F-12; Batch 7, R-1; review B7-3).
    const whoNote = make("p", "edit-who-note");
    const grid = make("div", "edit-grid");
    grid.append(
      byName(setting("defer", "Defer until", defer.wrap, deferLater), defer.bad),
      byName(setting("due", "Due", due.wrap), due.bad),
      setting("repeat", "Repeat", repeat),
      setting("who", "Who", who.box),
      whoNote,
      setting("suggested", "Suggested agent", suggested.box),
    );
    const notesPart = make("div", "edit-field edit-field-notes");
    // Named like the settings, so the notes read as their own part, not one more setting.
    notes.id = "detail-notes";
    const notesLabel = make("label", "edit-label", "Notes");
    notesLabel.htmlFor = notes.id;
    // On a task handed back with a question, how to answer it, where the answer goes (F-3). VoiceOver reads it with the notes.
    const answerHow = make("p", "edit-answer-how", ANSWER_HOW);
    answerHow.id = "detail-answer-how";
    answerHow.hidden = true;
    notesPart.append(notesLabel, answerHow, notes);
    const linked = linkedNotes(shell, id, notes, notesLabel, () => idle(notes));
    const opens = openButtons(shell, id);
    const waiting = make("div", "edit-waiting");
    // What an agent did on a task it finished or dropped, right under the title.
    const done = make("div", "edit-finished");
    let doneDrawn = "";
    const root = make("div", "edit");
    root.dataset.taskId = String(id);
    // The facts' line (the ID, where it stands, when it was made), drawn by
    // the lists into its own part, sits right under the title, so the ID an
    // agent names is seen at once (feedback 2026-11-22; before, under the notes).
    root.append(title, shell.parts.facts, done, opens.root, grid, notesPart, waiting);
    // When the person leaves a part without saving (a title left empty, say), it shows what is kept again.
    root.addEventListener("focusout", () => setTimeout(() => built?.id === id && built.update(task)));

    const update = (next: Task) => {
      task = next;
      // A task waiting for the person's OK: its box, with Approve, right under the
      // title and notes, and the settings after it, so Approve shows without
      // scrolling (security review, W-1 and W-2).
      if (task.waitingForOk ? grid.previousElementSibling !== waiting : grid.nextElementSibling !== notesPart) {
        if (task.waitingForOk) waiting.after(grid);
        else notesPart.before(grid);
      }
      if (idle(title)) title.value = task.title;
      if (idle(notes)) notes.value = task.notes;
      linked.update();
      opens.update();
      for (const [part, d] of [["deferUntil", defer], ["due", due]] as const) {
        // The day was set another way since it was marked: the box shows it, unmarked (R-5).
        if (d.stale()) d.mark(false);
        if (idle(d.field) && !d.wrong()) d.field.value = shown(task[part]);
        d.clear.hidden = task[part] === null;
      }
      if (idle(repeat)) {
        unit.value = task.repeat?.every ?? "";
        count.value = String(task.repeat?.interval ?? 1);
        for (const b of dayButtons) b.setAttribute("aria-pressed", String(task.repeat?.weekdays?.includes(b.dataset.weekday as Weekday) ?? false));
        layout();
      }
      who.update();
      suggested.update();
      const detail = shell.state.detail?.task.id === id ? shell.state.detail : null;
      const words = detail === null ? null : whoWords(detail);
      whoNote.hidden = words === null;
      if (words !== null && whoNote.textContent !== words) whoNote.textContent = words;
      // Only where Start can run on this Mac: "Start again" under a greyed Start would send the person nowhere (reviewer, R-12).
      const answer = detail !== null && !detail.startNeeds && stateOf(detail, new Date())?.kind === "handed-back";
      answerHow.hidden = !answer;
      if (answer) notes.setAttribute("aria-describedby", answerHow.id);
      else notes.removeAttribute("aria-describedby");
      const doneKey = detail === null ? "" : JSON.stringify([task.status, task.finishedAt, detail.trail.at(-1)?.id ?? null, new Date().toDateString()]);
      if (doneKey !== doneDrawn) {
        doneDrawn = doneKey;
        const box = detail === null ? null : finishedBy(detail, new Date());
        done.replaceChildren(...(box === null ? [] : [box]));
      }
      // Nothing left to change on a done or dropped task but its title and
      // notes: each setting is a plain fact, and one that holds nothing isn't
      // shown (Batch 26, S-18; before, only Defer until was greyed, F-24).
      // Bring back, or Reopen in Review, gives them back at once. The
      // controls are out of use too, so no key or click can reach them.
      const finished = task.status === "done" || task.status === "dropped";
      for (const control of [defer.field, defer.clear, deferTomorrow, deferWeek, due.field, due.clear, count, unit, ...dayButtons, who.box, suggested.box]) control.disabled = finished;
      const held = [
        task.deferUntil === null ? null : shown(task.deferUntil),
        task.due === null ? null : shown(task.due),
        task.repeat === null ? null : capital(repeatWords(task.repeat)),
        task.who === null ? null : label(task.who),
        task.suggestedAgent === null ? null : label(task.suggestedAgent),
      ];
      facts.forEach(({ part, asFact }, i) => {
        asFact(finished ? (held[i] ?? "") : null);
        part.hidden = finished && held[i] === null;
      });
      grid.hidden = finished && held.every((h) => h === null);
    };

    const keep = () => {
      saveTitle();
      saveNotes();
      defer.keep();
      due.keep();
    };

    /** The D key: the keys in Defer until, to type a day; Return then gives them back to the list. */
    const focusDefer = () => {
      defer.field.focus();
      defer.field.select();
      byKey = document.activeElement === defer.field;
    };

    const leave = () => {
      // Done or dropped, its days are facts and there is nothing to keep (S-18).
      if (task.status === "done" || task.status === "dropped") return;
      // Both boxes unread: one notice for the two, so neither hides the other (review, R-4).
      const left = [defer.leave(), due.leave()].filter((l) => l !== null);
      if (left.length > 0) shell.say(notChangedWords(task.title, left as [DayLeft, ...DayLeft[]]));
    };

    return { id, root, focusDefer, waiting, update, keep, leave };
  };

  // Typed and not left when the window closes or the app quits: saved now,
  // the way leaving the box saves it. Not on a timer while the person types: each
  // save of changed notes puts the old notes on the trail.
  for (const event of ["beforeunload", "pagehide"]) window.addEventListener(event, () => built?.keep());

  return {
    render() {
      const detail = shell.state.detail;
      if (built && built.id !== detail?.task.id) built.leave();
      if (!detail) {
        // The facts' part goes back to its own place in the pane, empty, before the task's parts go.
        if (built) shell.parts.fields.after(shell.parts.facts);
        if (built) shell.parts.fields.replaceChildren();
        built = null;
        return;
      }
      if (!built || built.id !== detail.task.id) {
        built = build(detail.task.id, detail.task);
        shell.parts.fields.replaceChildren(built.root);
        // Each task opens at its top: its row of actions and title first (F-8).
        shell.parts.detail.scrollTop = 0;
      }
      built.update(detail.task);
      // The waiting box, drawn afresh each time; Approve keeps the keys if it had them.
      const had = built.waiting.contains(document.activeElement) ? ((document.activeElement as HTMLElement).dataset.focusKey ?? null) : null;
      built.waiting.replaceChildren(...(detail.task.waitingForOk ? [waitingBox(shell, detail, new Date())] : []));
      if (had === null) return;
      const again = built.waiting.querySelector<HTMLElement>(`[data-focus-key="${CSS.escape(had)}"]`);
      if (again) again.focus({ preventScroll: true });
      // Approved, so Approve is gone: the keys go to Start, in the row of actions above, now there (G-4).
      // They settle there: a quick second Return or Space starts nothing (B40-1).
      else landOn(firstAction(shell), { settle: SETTLE_MS });
    },
    focusDefer() {
      built?.focusDefer();
    },
  };
}
