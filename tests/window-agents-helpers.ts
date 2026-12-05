// What the agents tests read on screen: a task's trail in the detail pane,
// Review's "Finished by agents" rows with what the agent did and their
// buttons, and what a row says about an agent working on it now.
import type { Page } from "playwright-core";
import type { Actor, SessionRecord } from "../src/store/index.ts";
import { eventually } from "./helpers/window.ts";
import { cli as CLI, ownSession as OWN, window as YOU } from "./helpers/store-setup.ts";

export { YOU };
export { CLI };
/** An agent in a session you opened yourself (no record in the store). */
export { OWN };
/** The app itself, ending a session whose program closed. */
export const APP: Actor = { kind: "app", why: "its program closed" };
/** An agent in a session the app started, as the connector works it out. */
export const inSession = (session: SessionRecord): Actor => ({ kind: "started session", via: "connector", session });

export interface TrailLine {
  who: string | null;
  /** How: "in session S-1", "at the command line". Null when there is nothing to add. */
  how: string | null;
  /** The moment, from the line's <time>. */
  when: string | null;
  /** The app's own words: what happened. Null for a line that is all someone's own words. */
  what: string | null;
  /** Someone's own words, set apart. */
  said: string | null;
  /** The colour the words are set apart in (an agent's colour). */
  colour: string | null;
}

/** Every line of the trail in the detail pane, as it shows. */
export function readTrail(page: Page): Promise<TrailLine[]> {
  return page.evaluate(() =>
    [...document.querySelectorAll<HTMLElement>("#detail-trail .trail-line")].map((li) => {
      const text = (selector: string) => li.querySelector(selector)?.textContent ?? null;
      return {
        who: text(".trail-who"),
        how: text(".trail-how"),
        when: li.querySelector<HTMLTimeElement>(".trail-when")?.dateTime ?? null,
        what: text(".trail-text"),
        said: text(".trail-said"),
        colour: li.querySelector<HTMLElement>(".trail-said")?.dataset.colour ?? null,
      };
    }),
  );
}

/** Click the task's row and wait until the detail pane holds it. */
export async function openTask(page: Page, id: number): Promise<void> {
  await page.click(`.row[data-task-id='${id}'] .row-title`);
  await page.waitForFunction((ref) => document.querySelector("#detail-facts dd[data-fact='id']")?.textContent === ref, `T-${id}`);
}

export interface FinishedRow {
  id: number;
  title: string;
  /** What the agent did, as the row shows it. */
  said: string | null;
  /** The whole of it, for when the row cuts it short. */
  saidInFull: string | null;
  buttons: string[];
}

/** Review's "Finished by agents" rows, and its Clear all if it has one. */
export function readFinished(page: Page): Promise<{ rows: FinishedRow[]; clearAll: string | null }> {
  return page.evaluate(() => {
    const section = document.querySelector<HTMLElement>("#view section.group[data-group='finished']");
    const rows = [...(section?.querySelectorAll<HTMLElement>(".row") ?? [])].map((row) => {
      const said = row.querySelector<HTMLElement>(".row-said");
      return {
        id: Number(row.dataset.taskId),
        title: row.querySelector(".row-title")!.textContent!,
        said: said?.textContent ?? null,
        saidInFull: said?.title ?? null,
        buttons: [...row.querySelectorAll(".row-actions button")].map((b) => b.textContent!),
      };
    });
    return { rows, clearAll: section?.querySelector(".review-clear-all")?.textContent ?? null };
  });
}

/** Wait until `check` passes on Review's finished rows, and give that reading back. */
export async function waitForFinished(page: Page, check: (rows: FinishedRow[]) => boolean, what: string) {
  let last: Awaited<ReturnType<typeof readFinished>> | null = null;
  try {
    await eventually(async () => check((last = await readFinished(page)).rows), 5_000, what);
  } catch (e) {
    throw new Error(`${(e as Error).message} Review showed: ${JSON.stringify(last)}`);
  }
  return last!;
}

/** The notice line at the bottom of the window. */
export const notice = (page: Page) => page.locator("#notice").textContent().then((t) => t ?? "");

/** Wait until the notice says something matching `words`. */
export async function noticeSays(page: Page, words: RegExp): Promise<string> {
  let said = "";
  await eventually(async () => words.test((said = await notice(page))), 5_000, `the notice to say ${String(words)} (it said "${said}")`);
  return said;
}

/** What a row says about who has it and an agent working on it now. */
export function readAgentRow(page: Page, id: number) {
  return page.evaluate((id) => {
    const row = document.querySelector<HTMLElement>(`#view .row[data-task-id='${id}']`);
    if (!row) return null;
    const tag = row.querySelector<HTMLElement>(".row-tag");
    // Since Batch 10 (F-20), an agent working now is a dot in its name, named "Working now" for VoiceOver.
    const dot = row.querySelector<HTMLElement>(".row-running");
    return {
      who: row.querySelector(".row-who")?.textContent ?? null,
      tag: tag?.textContent ?? dot?.getAttribute("aria-label") ?? null,
      running: dot !== null,
      /** The name's tooltip: who, since when. */
      about: dot?.closest<HTMLElement>(".row-who")?.title ?? null,
      rex: row.querySelector(".row-rex")?.textContent ?? null,
    };
  }, id);
}
