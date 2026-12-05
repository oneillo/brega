// Shared by the security review's window tests (Batch 5, the attacker
// "window"): the story every attack starts from, and how a test reads the
// spot a button sits on.
//
// The story: you hand "Sort the inbox" to Claude, and the heartbeat starts
// it as a hand-off, which nobody watches. Whatever that run adds waits for
// your OK. The attacks are what such a run can make the window show or do.
import type { Page } from "playwright-core";
import { HANDOFF_STARTER } from "../src/launch/handoffs.ts";
import { today as todayOf, type Actor, type SessionRecord, type Store, type Task } from "../src/store/index.ts";
import { firstDrawn, waitForScreen } from "./window-lists-screen.ts";
import { ownSession as OWN, window as YOU } from "./helpers/store-setup.ts";

export { YOU };
/** An agent in a session you opened yourself. */
export { OWN };

export interface Unwatched {
  /** Your task, handed to Claude. */
  inbox: Task;
  /** The hand-off session on it: nobody watching. */
  session: SessionRecord;
  /** That session, as the connector works it out. */
  run: Actor;
}

/** Hand a task of yours to Claude and start the hand-off, as the heartbeat does. */
export function unwatchedRun(store: Store): Unwatched {
  const inbox = store.addTask(YOU, { title: "Sort the inbox" });
  store.handOff(YOU, inbox.id, "claude");
  const { session } = store.startSession(HANDOFF_STARTER, inbox.id, "claude", { handoff: true });
  return { inbox, session, run: { kind: "started session", via: "connector", session } };
}

export const today = () => todayOf(new Date());

export async function openReview(page: Page): Promise<void> {
  await firstDrawn(page);
  await page.click(".tab[data-tab='review']");
  await waitForScreen(page, (s) => s.tab === "review", "Review");
}

/** The middle of what `selector` finds, as a place to click. */
export async function middleOf(page: Page, selector: string): Promise<{ x: number; y: number }> {
  const box = await page.locator(selector).boundingBox();
  if (!box) throw new Error(`Nothing on screen matches ${selector}.`);
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
}

/** Which tasks have a row in Review's "Waiting for your OK" now. */
export const waitingRows = (page: Page) =>
  page.evaluate(() => [...document.querySelectorAll<HTMLElement>("#view section.group[data-group='waiting'] .row")].map((row) => Number(row.dataset.taskId)));

/** A character by its number, so this file holds no invisible ones itself. */
const ch = (code: number) => String.fromCharCode(code);

/** The controls that turn text right to left (U+202A to U+202E, U+2066 to U+2069): an agent is shown them as codes (src/launch/message.ts), and so is the command line (src/cli/words.ts). */
export const DIRECTION_MARKS = new RegExp(`[${ch(0x202a)}-${ch(0x202e)}${ch(0x2066)}-${ch(0x2069)}]`);
/** "Right-to-left override", and the mark that ends it. */
export const RLO = ch(0x202e);
export const PDF = ch(0x202c);

/** The same words in Unicode's "tag" letters (U+E0020 to U+E007E): each stands for one plain letter, and none draws anything. */
export const tagged = (words: string) => [...words].map((c) => String.fromCodePoint(0xe0000 + c.codePointAt(0)!)).join("");

/** Whether the text holds a character that draws nothing: a zero-width one, a direction control, or a tag letter. */
export const drawsNothing = (text: string) =>
  [...text].some((c) => {
    const n = c.codePointAt(0)!;
    return (n >= 0x200b && n <= 0x200f) || (n >= 0x202a && n <= 0x202e) || (n >= 0x2060 && n <= 0x2069) || n === 0xfeff || (n >= 0xe0000 && n <= 0xe007f);
  });
