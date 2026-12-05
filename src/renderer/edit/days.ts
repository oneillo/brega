// Days in words, as you read them in the window: "Fri, Nov 20" and
// "tomorrow", and quick add's reading of the day at the end of a title. No
// database and no page here, so the tests read it directly. What a typed day
// means is read in one place for the window and the command line alike
// (src/days.ts, Batch 12), and given on from here as before.
import { dayFromWords, dayParts as parts } from "../../days.ts";
import { addDays } from "../../store/groups.ts";
import { shortDay } from "../../store/repeat.ts";
import type { Day } from "../../store/types.ts";

export { dayFromWords } from "../../days.ts";

/** A week from `today`: what "next week" means for defer and for dropping a task on Upcoming. */
export const nextWeek = (today: Day): Day => addDays(today, 7);

/**
 * A day as the window shows it: "Fri, Nov 20", with the year when it isn't
 * this year's. The same words the trail uses for a day, written once
 * (src/store/repeat.ts, shortDay).
 */
export const dayLabel: (day: Day, today: Day) => string = shortDay;

const WRITTEN = {
  weekday: { weekday: "long" },
  day: { day: "numeric", month: "short" },
  dayAndYear: { day: "numeric", month: "short", year: "numeric" },
} satisfies Record<string, Intl.DateTimeFormatOptions>;

/**
 * A day in a sentence, in the words the rows use for it (the lists'
 * dayWords, src/renderer/lists/words.ts): "today", "tomorrow", "yesterday",
 * the weekday for the week ahead ("Friday"), then the date ("Nov 20"), with
 * the year when it isn't this one. In the Mac's own language and region.
 */
export function daySaid(day: Day, today: Day, locale?: string): string {
  if (day === today) return "today";
  if (day === addDays(today, 1)) return "tomorrow";
  if (day === addDays(today, -1)) return "yesterday";
  const [y, m, d] = parts(day);
  const date = new Date(y, m - 1, d);
  if (day > today && day <= addDays(today, 6)) return new Intl.DateTimeFormat(locale, WRITTEN.weekday).format(date);
  return new Intl.DateTimeFormat(locale, y === parts(today)[0] ? WRITTEN.day : WRITTEN.dayAndYear).format(date);
}

/** What quick add understood: the title, and the due day the last words name. */
export interface Understood {
  title: string;
  due: Day;
  /** The words that named the day, as typed ("fri", "by nov 20"), to offer keeping them in the title. */
  words: string;
}

/** Small words before a day that go with it: "due fri", "by nov 20", "on monday". */
const LEADS = new Set(["due", "by", "on"]);

/**
 * Small words before a day that make it part of the title, not its due day:
 * "Plan meals for next week", "Notes from nov 20" (Batch 12). Read as a day,
 * they would leave a title cut short ("Plan meals for").
 */
const ABOUT = new Set(["for", "of", "from", "since", "until", "after", "about"]);

/**
 * Quick add's reading of what was typed: if its last one to three words
 * name a day ("Call the plumber fri", "Renew the lease in 2 weeks"), the
 * title without them and that day as Due. The longest reading wins. Null
 * when they don't, when a word in ABOUT comes right before them, or when
 * nothing would be left for the title. A short date with a slash is read
 * only after a word in LEADS ("Send the forms by 12/1"): at the end of a
 * title it is as often a score or a fraction ("Rate the talk 4/5", "Support
 * 24/7"; review B12-R1). The day boxes and the command line read it bare.
 */
export function readQuickAdd(text: string, today: Day, locale?: string): Understood | null {
  const words = text.trim().split(/\s+/);
  for (const size of [3, 2, 1]) {
    if (words.length <= size) continue;
    const due = dayFromWords(words.slice(-size).join(" "), today, locale);
    if (due === null) continue;
    let rest = words.length - size;
    const before = words[rest - 1]!.toLowerCase();
    if (ABOUT.has(before)) return null;
    if (words.at(-1)!.includes("/") && !LEADS.has(before)) return null;
    if (rest > 1 && LEADS.has(before)) rest--;
    return { title: words.slice(0, rest).join(" "), due, words: words.slice(rest).join(" ") };
  }
  return null;
}

/**
 * A short date with a slash, bare at the end of what was typed ("Fix the
 * gate 12/1"), which readQuickAdd leaves in the title (review B12-R1: it is
 * as often a score, "Episode 3/10"). Quick add offers it as the due day, kept
 * in the title until the person says so (Batch 25, F-23). Null when
 * readQuickAdd reads the words already, or they aren't such a date. Only the
 * window's Add a task: the command line and the connector read no day from a
 * title.
 */
export function readBareDate(text: string, today: Day, locale?: string): Understood | null {
  const words = text.trim().split(/\s+/);
  const last = words.at(-1)!;
  if (words.length < 2 || !last.includes("/") || readQuickAdd(text, today, locale) !== null) return null;
  const before = words.at(-2)!.toLowerCase();
  if (ABOUT.has(before) || LEADS.has(before)) return null;
  const due = dayFromWords(last, today, locale);
  return due === null ? null : { title: words.slice(0, -1).join(" "), due, words: last };
}
