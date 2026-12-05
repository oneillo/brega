// Reads what the window's lists show, as a test sees it: the tab in front,
// the switch, and each group with its heading, whether it is open, and its
// rows. Only what is on screen counts: a hidden group says so.
import type { Page } from "playwright-core";
import { eventually } from "./helpers/window.ts";

export interface ScreenRow {
  id: number;
  title: string;
  /** The day it is due, from the row's <time>, and the words it shows. */
  due: string | null;
  dueWords: string | null;
  late: boolean;
  /** The day it comes back, for a deferred row. */
  back: string | null;
  backWords: string | null;
  /** The finished or made day, on Review and Done. */
  day: string | null;
  who: string | null;
  /** Who finished it, in Done: "by you", "by Writer" (Batch 10, F-40). */
  by: string | null;
  tag: string | null;
  deferred: boolean;
  selected: boolean;
  done: boolean;
}

export interface ScreenGroup {
  key: string;
  title: string | null;
  count: number | null;
  open: boolean;
  /** Takes no room on screen (an empty group). */
  hidden: boolean;
  rows: ScreenRow[];
  /** The "N more" line, if there is one. */
  more: string | null;
}

export interface Screen {
  tab: string | null;
  reviewCount: number | null;
  whose: string | null;
  counts: Record<string, number>;
  showDeferred: boolean | null;
  groups: ScreenGroup[];
  empty: string | null;
}

export function readScreen(page: Page): Promise<Screen> {
  return page.evaluate(() => {
    const text = (el: Element | null | undefined) => el?.textContent ?? null;
    const view = document.getElementById("view")!;
    const tab = document.querySelector<HTMLElement>("#tabs .tab[aria-selected='true']")?.dataset.tab ?? null;
    const reviewCount = text(document.querySelector("#tabs .tab[data-tab='review'] .tab-count"));
    const counts: Record<string, number> = {};
    for (const option of view.querySelectorAll<HTMLElement>(".whose-option")) counts[option.dataset.whose!] = Number(text(option.querySelector(".whose-count")));
    const whose = view.querySelector<HTMLElement>(".whose-option[aria-pressed='true']")?.dataset.whose ?? null;
    const box = view.querySelector<HTMLInputElement>(".show-deferred input");
    const groups = [...view.querySelectorAll<HTMLElement>("section.group")].map((section) => ({
      key: section.dataset.group!,
      title: text(section.querySelector(".group-title")),
      count: section.querySelector(".group-count") ? Number(text(section.querySelector(".group-count"))) : null,
      open: !section.classList.contains("closed"),
      hidden: getComputedStyle(section).display === "none",
      more: text(section.querySelector(".group-more")),
      rows: [...section.querySelectorAll<HTMLElement>(".row")].map((row) => {
        const due = row.querySelector<HTMLTimeElement>(".row-due");
        const back = row.querySelector<HTMLTimeElement>(".row-back");
        return {
          id: Number(row.dataset.taskId),
          title: text(row.querySelector(".row-title"))!,
          due: due?.dateTime ?? null,
          dueWords: text(due),
          late: due?.classList.contains("late") ?? false,
          back: back?.dateTime ?? null,
          backWords: text(back),
          day: row.querySelector<HTMLTimeElement>(".row-day")?.dateTime ?? null,
          who: text(row.querySelector(".row-who")),
          by: text(row.querySelector(".row-by")),
          // A status tag, or since Batch 10 (F-20) the dot in an agent's name for one working now, named for VoiceOver.
          tag: text(row.querySelector(".row-tag")) ?? row.querySelector(".row-running")?.getAttribute("aria-label") ?? null,
          deferred: row.classList.contains("deferred"),
          selected: row.getAttribute("aria-selected") === "true",
          // A waiting reminder (Batch 34) has no box to tick.
          done: row.querySelector<HTMLInputElement>(".row-done")?.checked ?? false,
        };
      }),
    }));
    return {
      tab,
      reviewCount: reviewCount === null ? null : Number(reviewCount),
      whose,
      counts,
      showDeferred: box ? box.checked : null,
      groups,
      empty: text(view.querySelector(".view-empty")),
    };
  });
}

/** The group with this key, from a reading. */
export function group(screen: Screen, key: string): ScreenGroup {
  const found = screen.groups.find((g) => g.key === key);
  if (!found) throw new Error(`The window has no group ${key}.`);
  return found;
}

/** Each group's titles, for the groups on screen. */
export const titlesOnScreen = (screen: Screen) =>
  Object.fromEntries(screen.groups.filter((g) => !g.hidden).map((g) => [g.key, g.rows.map((r) => r.title)]));

/** Wait until the window shows what `check` looks for in it, and give that reading back. */
export async function waitForScreen(page: Page, check: (screen: Screen) => boolean, what: string, ms = 5_000): Promise<Screen> {
  let last: Screen | null = null;
  try {
    await eventually(async () => check((last = await readScreen(page))), ms, what);
  } catch (e) {
    throw new Error(`${(e as Error).message} The window showed: ${JSON.stringify(last)}`);
  }
  return last!;
}

/** The window's first drawing of the list. */
export const firstDrawn = (page: Page) => page.waitForSelector("#view section.group", { state: "attached" });
