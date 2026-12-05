// The scenes in the empty pane (Batch 16, item 3): one list, in their fixed
// order, the garita first. A scene is two files in this folder,
// scenes/<id>.svg and scene-<id>.css (tests/scene-file.test.ts holds what
// they may hold). To add one, add its two files and its id at the end of
// SCENES: nothing else.
//
// Which one shows: one a day, the same all day, the next one the day after,
// by the date alone (the window's "today", so the scene and the list's Today
// change together at midnight). The garita is the day this shipped, and the
// first run (no tasks at all) always has it. No setting.
import type { Day } from "../../store/types.ts";

export const SCENES: readonly string[] = ["garita", "coqui", "faro", "casita", "yola", "yunque", "sanjuan"];

/** The day the garita shows, and the next scene the day after. */
export const FIRST_DAY: Day = "2026-11-16";

/** Whole days from `from` to `to`, both written YYYY-MM-DD: a day is a day, whatever the clocks did. */
function daysBetween(from: Day, to: Day): number {
  const utc = (day: Day) => {
    const [y, m, d] = day.split("-").map(Number);
    return Date.UTC(y!, m! - 1, d!);
  };
  return Math.round((utc(to) - utc(from)) / 86_400_000);
}

/** The scene for `today`: the garita on the first run. */
export function sceneFor(today: Day, firstRun: boolean): string {
  if (firstRun) return SCENES[0]!;
  const n = SCENES.length;
  return SCENES[((daysBetween(FIRST_DAY, today) % n) + n) % n]!;
}
