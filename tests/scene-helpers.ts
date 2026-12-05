// What the scene's tests share (Batch 12, item 1): where the scene is in
// the empty pane, read from the page, the window's size set from the app,
// and the day it goes by (Batch 16, item 3). The window stays hidden (helpers/window.ts).
import type { ElectronApplication, Page } from "playwright-core";
import type { Store } from "../src/store/index.ts";
import { CHANNELS } from "../src/window/contract.ts";
import { eventually } from "./helpers/window.ts";
import { CLI, TODAY } from "./window-edit-helpers.ts";

export interface Box {
  l: number;
  t: number;
  r: number;
  b: number;
}

export interface SceneNow {
  /** The drawing can be seen: in the page, laid out, and not hidden. */
  shown: boolean;
  /** The drawing's box (the svg). */
  box: Box | null;
  /** The pane with no task open, its box and the height inside its padding. */
  pane: Box | null;
  room: number;
  /** The pane's words ("Select a task to see its details."), when they can be seen. */
  words: Box | null;
}

/** Where the scene is now. */
export const sceneNow = (page: Page): Promise<SceneNow> =>
  page.evaluate(() => {
    const boxOf = (el: Element) => {
      const r = el.getBoundingClientRect();
      return { l: r.left, t: r.top, r: r.right, b: r.bottom };
    };
    const pane = document.getElementById("detail-none")!;
    const svg = pane.querySelector(".detail-scene svg");
    const words = pane.querySelector(".detail-none-words");
    const seen = (el: Element | null) => el !== null && el.getClientRects().length > 0 && getComputedStyle(el).visibility === "visible";
    const s = getComputedStyle(pane);
    const shown = seen(svg) && svg!.getBoundingClientRect().width > 0;
    return {
      shown,
      box: shown ? boxOf(svg!) : null,
      pane: seen(pane) ? boxOf(pane) : null,
      room: pane.clientHeight - parseFloat(s.paddingTop) - parseFloat(s.paddingBottom),
      words: seen(words) ? boxOf(words!) : null,
    };
  });

/** Set the window's inside to `width` by `height`, and wait until the page has it. */
export async function sizeTo(app: ElectronApplication, page: Page, width: number, height: number): Promise<void> {
  await app.evaluate(({ BrowserWindow }, [w, h]) => BrowserWindow.getAllWindows()[0]!.setContentSize(w!, h!), [width, height]);
  await page.waitForFunction(([w, h]) => document.body.clientWidth === w && innerHeight === h, [width, height]);
  await page.evaluate(() => new Promise(requestAnimationFrame));
}

/** A few of the person's tasks, due today, so the list has rows and it isn't the first run. Gives the first one's ID. */
export function someTasks(store: Store): number {
  const first = store.addTask(CLI, { title: "Call the bank about the new card", due: TODAY }).id;
  for (const title of ["Write the weekly update", "Order more coffee beans"]) store.addTask(CLI, { title, due: TODAY });
  return first;
}

/** Wait until the scene is as `check` wants it, and say where it is. */
export async function sceneWhen(page: Page, check: (now: SceneNow) => boolean, what: string): Promise<SceneNow> {
  const now = await eventually(async () => {
    const s = await sceneNow(page);
    return check(s) ? s : null;
  }, 5_000, what);
  return now!;
}

/**
 * What is off the middle of the pane (Batch 16, item 2): the scene, and its
 * words when they show, each centred across, and the two together centred
 * down, inside the pane's padding (the same all round each way). Empty when
 * all is in the middle, to a pixel.
 */
export function offCentre(now: SceneNow): string[] {
  if (!now.pane || !now.box) return ["no pane or no scene"];
  const off: string[] = [];
  const across = (now.pane.l + now.pane.r) / 2;
  const down = (now.pane.t + now.pane.b) / 2;
  const mid = (a: number, b: number) => (a + b) / 2;
  if (Math.abs(mid(now.box.l, now.box.r) - across) > 1) off.push(`the scene's middle is at ${mid(now.box.l, now.box.r)} across, the pane's at ${across}`);
  if (now.words && Math.abs(mid(now.words.l, now.words.r) - across) > 1) off.push(`the words' middle is at ${mid(now.words.l, now.words.r)} across, the pane's at ${across}`);
  const top = now.words ? Math.min(now.words.t, now.box.t) : now.box.t;
  const bottom = now.words ? Math.max(now.words.b, now.box.b) : now.box.b;
  if (Math.abs(mid(top, bottom) - down) > 1) off.push(`the middle of the words and the scene is at ${mid(top, bottom)} down, the pane's at ${down}`);
  return off;
}

/** Under the test runner only, the time the window goes by (src/main/ipc.ts, windowClock): the Mac's own time, "2026-11-18T09:00". */
export const NOW_ENV = "TASKS_TEST_NOW";

/** Noon on `day`, as the window's clock takes it. */
export const noonOn = (day: string) => `${day}T12:00:00`;

/**
 * Set the window's clock to `at` while the app runs (Batch 16, item 3). With
 * `tell`, the window is told at once, as after any change; without it, only
 * the app's own look for a new day finds it, as at midnight.
 */
export async function clockTo(app: ElectronApplication, at: string, tell = true): Promise<void> {
  await app.evaluate((_electron, [name, value]) => void (process.env[name!] = value), [NOW_ENV, at]);
  if (tell) await app.evaluate(({ BrowserWindow }, channel) => BrowserWindow.getAllWindows().forEach((w) => w.webContents.send(channel)), CHANNELS.changed);
}

/** The scene the pane has now: its id. */
export const sceneShown = (page: Page): Promise<string | null> => page.evaluate(() => document.querySelector<HTMLElement>(".detail-scene")?.dataset.scene ?? null);

/** Wait until the pane has scene `id`. */
export async function sceneIs(page: Page, id: string, what = `the scene ${id}`): Promise<void> {
  await eventually(async () => ((await sceneShown(page)) === id ? true : null), 5_000, what);
}
