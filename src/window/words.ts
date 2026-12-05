// Words the window's notices share, said by the window (src/renderer/) and
// by the main process for it (src/main/). Plain functions and fixed words, no
// page and no store, so both bundles can load this file and the tests read it
// directly.
//
// A notice names a task by its title, in quotes and cut short if long, never
// by its number: the list never shows the number (Batch 10, F-7).

/** The most characters of a title a notice shows before it is cut. */
export const NAMED_MOST = 40;

/** A task as a notice names it: "Water the plants", or "Email Sam about the vendor renewals…" when long. */
export function named(title: string): string {
  const whole = title.trim().replace(/\s+/g, " ");
  // By characters as the person reads them, so a cut never splits one in two.
  const chars = Array.from(whole);
  if (chars.length <= NAMED_MOST) return `"${whole}"`;
  const cut = chars.slice(0, NAMED_MOST - 1).join("");
  // At the last space, unless that would leave too little.
  const space = cut.lastIndexOf(" ");
  const kept = space >= NAMED_MOST / 2 ? cut.slice(0, space) : cut;
  return `"${kept.replace(/[\s,.;:!?-]+$/, "")}…"`;
}

// The tasks file busy in another program (Batch 10, F-37) --------------------------

/** After about a second of waiting for the tasks file. */
export const WAITING_FOR_FILE = "Waiting for your tasks file: another program, such as an agent, is writing to it.";
/** The wait ended and the change was made, where nothing else says so. */
export const FILE_FREE_AGAIN = "Saved. Your tasks file is free again.";
/** The wait ran out. */
export const FILE_STAYED_BUSY = "Nothing was changed: another program, such as an agent, kept your tasks file busy for too long. Try again in a moment.";
